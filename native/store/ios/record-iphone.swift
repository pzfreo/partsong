// Records a cable-connected iPhone's screen and sound (as QuickTime's "New Movie Recording" does), for review-demo.js.
// Usage: rec <out.mov> <seconds>   (or: rec --list)
import AVFoundation
import CoreMediaIO

var prop = CMIOObjectPropertyAddress(
    mSelector: CMIOObjectPropertySelector(kCMIOHardwarePropertyAllowScreenCaptureDevices),
    mScope: CMIOObjectPropertyScope(kCMIOObjectPropertyScopeGlobal),
    mElement: CMIOObjectPropertyElement(kCMIOObjectPropertyElementMain))
var allow: UInt32 = 1
CMIOObjectSetPropertyData(CMIOObjectID(kCMIOObjectSystemObject), &prop, 0, nil, UInt32(MemoryLayout<UInt32>.size), &allow)

func phone() -> AVCaptureDevice? {
    let s = AVCaptureDevice.DiscoverySession(deviceTypes: [.external], mediaType: nil, position: .unspecified)
    return s.devices.first { $0.hasMediaType(.muxed) }
}
var dev: AVCaptureDevice? = nil
for _ in 0..<160 { dev = phone(); if dev != nil { break }; RunLoop.current.run(until: Date().addingTimeInterval(0.25)) }
let args = CommandLine.arguments
if args.count > 1 && args[1] == "--list" {
    let s = AVCaptureDevice.DiscoverySession(deviceTypes: [.external, .builtInWideAngleCamera], mediaType: nil, position: .unspecified)
    for d in s.devices { print(d.localizedName, d.modelID, d.hasMediaType(.muxed)) }
    exit(0)
}
guard let d = dev else { print("no iPhone screen found"); exit(1) }
let session = AVCaptureSession()
let input = try AVCaptureDeviceInput(device: d)
session.addInput(input)
let output = AVCaptureMovieFileOutput()
session.addOutput(output)
session.startRunning()
final class Done: NSObject, AVCaptureFileOutputRecordingDelegate {
    func fileOutput(_ o: AVCaptureFileOutput, didFinishRecordingTo url: URL, from c: [AVCaptureConnection], error: Error?) {
        print("saved", url.path, error.map { "\($0)" } ?? "")
        exit(0)
    }
}
let done = Done()
Thread.sleep(forTimeInterval: 1)
let url = URL(fileURLWithPath: args[1])
try? FileManager.default.removeItem(at: url)
output.startRecording(to: url, recordingDelegate: done)
print("recording", d.localizedName)
let secs = Double(args.count > 2 ? args[2] : "60") ?? 60
// Stops early when the file named STOP appears beside the output.
let stop = url.deletingLastPathComponent().appendingPathComponent("STOP")
try? FileManager.default.removeItem(at: stop)
let t0 = Date()
while Date().timeIntervalSince(t0) < secs && !FileManager.default.fileExists(atPath: stop.path) {
    RunLoop.current.run(until: Date().addingTimeInterval(0.2))
}
output.stopRecording()
RunLoop.current.run(until: Date().addingTimeInterval(10))
