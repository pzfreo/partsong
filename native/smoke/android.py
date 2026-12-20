#!/usr/bin/env python3
"""The Android app in the emulator: installs the build, reads the sample and
tries the practice screen, finding each thing to tap by its words on the screen
(uiautomator), not by where it was last time. Passes if every step is found.
Usage: smoke/android.py <build name> <apk> [avd, default partsong_test]"""
import os, re, subprocess, sys, time

NAME, APK = sys.argv[1], sys.argv[2]
AVD = sys.argv[3] if len(sys.argv) > 3 else "partsong_test"
SDK = os.environ.get("ANDROID_HOME", os.path.expanduser("~/Library/Android/sdk"))
ADB = f"{SDK}/platform-tools/adb"


def adb(*args, timeout=60):
    return subprocess.run([ADB, *args], capture_output=True, text=True, timeout=timeout).stdout


def screen():
    """What's on the screen: (words, left, top, right, bottom) for each thing with words."""
    adb("shell", "uiautomator", "dump", "/sdcard/ui.xml")
    found = []
    for node in re.findall(r"<node [^>]*>", adb("shell", "cat", "/sdcard/ui.xml")):
        words = re.search(r' text="([^"]*)"', node).group(1) or re.search(r'content-desc="([^"]*)"', node).group(1)
        box = [int(n) for n in re.findall(r"\d+", re.search(r'bounds="([^"]*)"', node).group(1))]
        if words.strip():
            found.append((words.replace("&#10;", " ").replace("&amp;", "&"), *box))
    return found


def find(pattern, wait=30):
    """The first thing whose words match, waiting for it."""
    end = time.time() + wait
    while True:
        for thing in screen():
            if re.search(pattern, thing[0]) and thing[3] - thing[1] < 1080:
                return thing
        if time.time() > end:
            raise SystemExit(f"android: FAILED (nothing on the screen matches {pattern!r})")
        time.sleep(1)


def tap(pattern, wait=30):
    words, left, top, right, bottom = find(pattern, wait)
    adb("shell", "input", "tap", str((left + right) // 2), str((top + bottom) // 2))
    print(f"android: tapped {words!r}")
    time.sleep(1.5)


BARS = "com.android.internal.systemui.navbar."
bar = None
started = False
if "emulator-" not in adb("devices"):
    subprocess.Popen([f"{SDK}/emulator/emulator", "-avd", AVD, "-no-window", "-no-audio", "-no-snapshot", "-memory", "6144", "-cores", "6"],
                     stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    started = True
    adb("wait-for-device", timeout=180)
    for _ in range(90):
        if adb("shell", "getprop", "sys.boot_completed").strip() == "1":
            break
        time.sleep(2)
    time.sleep(10)
try:
    bar = adb("shell", "settings", "get", "secure", "navigation_mode").strip()
    print("android:", adb("install", "-r", APK, timeout=180).strip().splitlines()[-1])
    adb("shell", "pm", "clear", "app.partsong")
    # (Android's three buttons, taller than the gesture bar: they once covered Play, which the taps below would miss)
    adb("shell", "cmd", "overlay", "enable-exclusive", "--category", BARS + "threebutton")
    time.sleep(3)
    if adb("shell", "settings", "get", "secure", "navigation_mode").strip() != "0":
        raise SystemExit("android: FAILED (the emulator didn't change to the three buttons)")
    adb("shell", "am", "start", "-n", "app.partsong/.MainActivity")
    shown = f"v{NAME}" if NAME.isdigit() else NAME  # (a release, built from main, is shown as the site's is: v477)
    try:
        find(rf"^{re.escape(shown)}( · Android app)?$", 60)  # (the header's version: this build, not an older one left installed)
    except SystemExit:
        raise SystemExit(f"android: FAILED (the app doesn't show {shown}: not build {NAME}, or it didn't start)")
    tap(r"^Try a sample( score)?$")  # (the footer's: the big button is Hear a sample, already read)
    tap(r"^Read music$", 60)
    # (the check of the systems is shown only when they differ: the sample's don't)
    words = find(r"lines of music in all|^Share\b", 420)[0]
    if "lines of music" in words:
        tap(r"^Next: read the notes")
    find(r"^Share\b", 300)  # the practice screen's tabs
    print("android: read the sample")
    if any(re.search(r"^Which part do you sing", t[0]) for t in screen()):
        tap(r"^Close$")
    for tab, heading in [(r"^\S ?\d+$", r"^Tempo$"), (r"^Mix$", r"^Other parts"), (r"^Bars$", r"^Bars to practise$"), (r"^Share$", r"^Send a link to another singer$"), (r"^Part \d|^Your part$", r"^Read again$")]:
        tap(tab)
        find(heading, 10)
    find(r"^Report a problem$", 10)
    tap(r"^Close$")
    tap(r"^Play$")
    find(r"^Pause$", 20)
    tap(r"^Pause$")
    print(f"android: passed ({NAME})")
finally:
    adb("shell", "am", "force-stop", "app.partsong")  # (before the emulator goes: stopping it mid-write once spoiled the app's store)
    if bar in ("1", "2"):  # (as it was)
        adb("shell", "cmd", "overlay", "enable-exclusive", "--category", BARS + ("twobutton" if bar == "1" else "gestural"))
    time.sleep(2)
    if started:
        adb("emu", "kill")
