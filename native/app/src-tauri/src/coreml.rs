//! iPhone and iPad: the staff finder and the encoder on Apple's Neural Engine,
//! through Core ML (the same models, converted: native/coreml). Called through its own classes,
//! as away.rs calls the system; where any of it fails the app's own reader does
//! the work, as before.
use objc2::rc::{autoreleasepool, Allocated, Retained};
use objc2::runtime::{AnyClass, AnyObject};
use objc2::msg_send;
use objc2_foundation::NSString;
use std::ffi::{c_char, c_int, c_void};
use std::path::Path;

extern "C" {
    fn dlopen(path: *const c_char, mode: c_int) -> *mut c_void;
}

// MLMultiArrayDataType
const FLOAT32: isize = 0x10000 | 32;
const INT32: isize = 0x20000 | 32;
/// MLComputeUnits: where Core ML may run a model (the processor takes what the Neural Engine can't).
pub const CPU_AND_NEURAL_ENGINE: isize = 3;

const WIN: usize = 320;
/// A staff's context: 1280 positions of 512 values.
const CONTEXT: [usize; 2] = [1280, 512];

/// A model Core ML has ready.
struct Net(Retained<AnyObject>);
// (from any thread, but one at a time: lib.rs keeps each behind a lock)
unsafe impl Send for Net {}
unsafe impl Sync for Net {}

pub struct StaffFinder(Net);
pub struct Encoder(Net);

fn class(name: &std::ffi::CStr) -> Result<&'static AnyClass, String> {
    AnyClass::get(name).ok_or_else(|| format!("no {}", name.to_string_lossy()))
}

unsafe fn failed(what: &str, error: *mut AnyObject) -> String {
    if error.is_null() {
        return format!("{what} failed");
    }
    let said: Option<Retained<NSString>> = msg_send![error, localizedDescription];
    format!("{what}: {}", said.map(|s| s.to_string()).unwrap_or_default())
}

/// What the system raises as an exception, as an error (it would end the app).
/// (Inside the autorelease pool: the exception may be in it.)
fn caught<T>(ask: impl FnOnce() -> Result<T, String>) -> Result<T, String> {
    objc2::exception::catch(std::panic::AssertUnwindSafe(ask)).unwrap_or_else(|e| Err(format!("an exception: {}", e.map_or("nil".to_string(), |e| e.to_string()))))
}

impl Net {
    /// From the compiled model (a .mlmodelc folder). The first time on a
    /// device, the system prepares it for the Neural Engine, and keeps that.
    fn load(path: &Path, units: isize) -> Result<Net, String> {
        autoreleasepool(|_| caught(|| unsafe {
            dlopen(c"/System/Library/Frameworks/CoreML.framework/CoreML".as_ptr(), 1);
            let path = NSString::from_str(&path.to_string_lossy());
            let url: Option<Retained<AnyObject>> = msg_send![class(c"NSURL")?, fileURLWithPath: &*path, isDirectory: true];
            let url = url.ok_or("no address for the model")?;
            let set: Retained<AnyObject> = msg_send![class(c"MLModelConfiguration")?, new];
            let _: () = msg_send![&*set, setComputeUnits: units];
            let mut error: *mut AnyObject = std::ptr::null_mut();
            let model: Option<Retained<AnyObject>> = msg_send![class(c"MLModel")?, modelWithContentsOfURL: &*url, configuration: &*set, error: &mut error];
            model.map(Net).ok_or_else(|| failed("the model", error))
        }))
    }

    /// One input (its shape, outermost first) to one output of `rows` x `cols`
    /// values: `take` is given where they are and how far apart the rows, and
    /// the values in a row, are (rows can be longer than what's in them).
    fn ask<T>(&self, input: (&str, &[usize], &[f32]), output: &str, kind: isize, [rows, cols]: [usize; 2], take: impl FnOnce(*const c_void, usize, usize) -> T) -> Result<T, String> {
        let (name, shape, values) = input;
        if values.len() != shape.iter().product::<usize>() {
            return Err(format!("{} values for {name}", values.len()));
        }
        let steps: Vec<usize> = (0..shape.len()).map(|i| shape[i + 1..].iter().product()).collect();
        autoreleasepool(|_| caught(|| unsafe {
            let mut error: *mut AnyObject = std::ptr::null_mut();
            let numbers = |of: &[usize]| -> Result<Retained<AnyObject>, String> {
                let list: Retained<AnyObject> = msg_send![class(c"NSMutableArray")?, new];
                for &n in of {
                    let n: Retained<AnyObject> = msg_send![class(c"NSNumber")?, numberWithInteger: n as isize];
                    let _: () = msg_send![&*list, addObject: &*n];
                }
                Ok(list)
            };
            // The values where they are: they outlive the question.
            let made: Allocated<AnyObject> = msg_send![class(c"MLMultiArray")?, alloc];
            let array: Option<Retained<AnyObject>> = msg_send![made,
                initWithDataPointer: values.as_ptr() as *mut c_void,
                shape: &*numbers(shape)?,
                dataType: FLOAT32,
                strides: &*numbers(&steps)?,
                deallocator: std::ptr::null_mut::<block2::Block<dyn Fn(*mut c_void)>>(),
                error: &mut error];
            let array = array.ok_or_else(|| failed(name, error))?;
            let value: Retained<AnyObject> = msg_send![class(c"MLFeatureValue")?, featureValueWithMultiArray: &*array];
            let named: Retained<AnyObject> = msg_send![class(c"NSDictionary")?, dictionaryWithObject: &*value, forKey: &*NSString::from_str(name)];
            let made: Allocated<AnyObject> = msg_send![class(c"MLDictionaryFeatureProvider")?, alloc];
            let asked: Option<Retained<AnyObject>> = msg_send![made, initWithDictionary: &*named, error: &mut error];
            let asked = asked.ok_or_else(|| failed("the question", error))?;
            let answer: Option<Retained<AnyObject>> = msg_send![&*self.0, predictionFromFeatures: &*asked, error: &mut error];
            let answer = answer.ok_or_else(|| failed("the answer", error))?;
            let value: Option<Retained<AnyObject>> = msg_send![&*answer, featureValueForName: &*NSString::from_str(output)];
            let value = value.ok_or_else(|| format!("no {output} in the answer"))?;
            let map: Option<Retained<AnyObject>> = msg_send![&*value, multiArrayValue];
            let map = map.ok_or_else(|| format!("no values in {output}"))?;
            let (has, count): (isize, isize) = (msg_send![&*map, dataType], msg_send![&*map, count]);
            if has != kind || count as usize != rows * cols {
                return Err(format!("{count} values of kind {has:#x} in {output}"));
            }
            let strides: Retained<AnyObject> = msg_send![&*map, strides];
            let stride = |i: usize| -> usize {
                let n: Retained<AnyObject> = msg_send![&*strides, objectAtIndex: i];
                let n: isize = msg_send![&*n, integerValue];
                n as usize
            };
            let at: *mut c_void = msg_send![&*map, dataPointer];
            Ok(take(at, stride(1), stride(2)))
        }))
    }
}

impl StaffFinder {
    pub fn load(path: &Path, units: isize) -> Result<StaffFinder, String> {
        Net::load(path, units).map(StaffFinder)
    }

    /// One tile's input (3 x 320 x 320) to the class of each of its pixels.
    pub fn classes(&self, tile: &[f32]) -> Result<Vec<u8>, String> {
        self.0.ask(("tiles", &[1, 3, WIN, WIN], tile), "classes", INT32, [WIN, WIN], |at, down, along| {
            let at = at as *const i32;
            (0..WIN * WIN).map(|i| unsafe { *at.add(i / WIN * down + i % WIN * along) as u8 }).collect()
        })
    }
}

impl Encoder {
    pub fn load(path: &Path, units: isize) -> Result<Encoder, String> {
        Net::load(path, units).map(Encoder)
    }

    /// A staff's image (256 x 1280) to its context, as homr-rs's encoder gives it.
    pub fn encode(&self, staff: &[f32]) -> Result<Vec<f32>, String> {
        let [rows, cols] = CONTEXT;
        let context: Vec<f32> = self.0.ask(("staff", &[1, 1, 256, 1280], staff), "context", FLOAT32, CONTEXT, |at, down, along| {
            let at = at as *const f32;
            (0..rows * cols).map(|i| unsafe { *at.add(i / cols * down + i % cols * along) }).collect()
        })?;
        // (16-bit numbers: anything past them would be read as wrong music)
        if context.iter().all(|v| v.is_finite()) { Ok(context) } else { Err("a context that isn't all numbers".into()) }
    }
}
