# Android dev loop: how an agent builds, runs and checks the app

Status: **proposal, waiting on the owner's decision** (2026-12-08). Nothing here is
installed yet. When a choice is made, this file becomes the how-to and
`apps/mobile/README.md` links to it.

## The problem

The native app (#18) is the one surface no agent can see. The web has Playwright
and the preview tools; the app has `check:mobile` (types and hooks lint) and
nothing that runs it. `docs/native-parity.md` lists "no automated UI coverage for
the native screens" as an open gap, and every device check so far (#200, the APK
loop) has needed the owner's hands.

The goal is a loop where an agent can:

1. build the app (or just push new JS to it),
2. open it on an Android device,
3. look at a screen, tap, type and scroll,
4. save evidence (screenshots, a short video, logs) into the PR,

without the owner's phone in their hand, and with the owner able to watch or take
over from the laptop.

## What this machine already has (checked 2026-12-08)

| Piece | State |
| --- | --- |
| Phone | Nothing Phone, Android 16, 1080×2344, connected over USB and **authorized** for `adb` |
| `adb` | `/usr/bin/adb` |
| Android SDK | `~/Android/Sdk`: platform 36, build-tools 35/36, NDK 27, cmdline-tools. **No emulator package, no system image**, and `ANDROID_HOME` is unset |
| Virtualization | `/dev/kvm` present, 12 cores, 30 GB RAM (about 9 GB free while working) |
| Disk | 423 GB free on `/home` |
| App on the phone | `com.endlessai.quiz` 0.1.0, a release APK side-loaded on 2026-10-01 (the local APK loop) |
| App deps | Expo SDK 57, RN 0.86, `expo-dev-client` already a dependency, `eas.json` has a `development` profile |
| Not installed | `scrcpy`, the Android emulator, `agent-device`, Maestro |
| T3 Code Device hub | Exists (`device_*` tools), but **Agent device access is off** in Settings → Integrations → Devices |

## The four layers

These are separate decisions. A good setup picks one answer per layer.

### 1. The owner's view: scrcpy (recommended, no real alternative)

[scrcpy](https://github.com/Genymobile/scrcpy) mirrors and controls an Android
device from the laptop over the USB cable `adb` already uses. Mouse is touch,
keyboard is keyboard, and it works on the lock screen, so the PIN can be typed on
the laptop. It installs no app on the phone and is in the Arch repos
(`sudo pacman -S scrcpy`). It works the same on an emulator.

It is for a person, not an agent: it shows a window, it does not give an agent
anything to read. That is layer 3.

The thread "Android Phone Control From Laptop" covers this in more detail.

### 2. Where the app runs: emulator for agents, phone for the owner (recommended)

| | Emulator (AVD, KVM) | The owner's phone |
| --- | --- | --- |
| Agent can use it unattended | Yes, it is disposable | Only with care: it is a personal phone with notifications, accounts and a lock screen |
| Parallel agents | One AVD per worktree is possible (about 2-4 GB RAM each); 1-2 at a time on this laptop | One at a time |
| Reset to a clean state | `-wipe-data`, snapshots | Uninstall the app and clear its data |
| Real performance, haptics, gestures, OEM quirks | No | Yes |
| T3 Device panel | Yes (it lists emulators) | Not listed as a device; reached only through `adb` |
| Setup cost | about 3 GB download (emulator + one `google_apis` x86_64 image), once | None |

**Recommendation:** an Android 16 emulator is the agent's default target. The phone
stays the owner's, used for the final device check on UI PRs (which already go to
the owner), watched and driven through scrcpy. An agent touches the phone only when
a task says so, and never types the owner's PIN: if the phone is locked, the agent
stops and asks.

### 3. The agent's eyes and hands: agent-device (recommended)

[`agent-device`](https://github.com/callstack/agent-device) (Callstack, open source,
v0.21, `npm i -g agent-device`) is a CLI and MCP server made for exactly this. On
Android it works through `adb` on emulators and physical devices:

- `snapshot -i` returns the accessibility tree as short text with refs, which is far
  cheaper for an agent than reading screenshots, and `press @ref` / `fill` act on it;
- `screenshot`, video recording, `logs`, crash details and React Native render
  profiles are the evidence for a PR;
- a working run can be saved as an `.ad` script or exported as **Maestro YAML**, which
  is how layer 4 gets its tests;
- it coordinates device access between parallel worktrees, so two agents do not
  drive the same emulator.

The T3 Code Device hub uses the same CLI: `device_open` boots an emulator, shows it in
the thread's Device panel for the owner, and hands the agent an `agent-device`
command pinned to it. That needs the owner to turn on **Device hub** and **Agent
device access** in Settings → Integrations → Devices (it applies to new threads).

Alternatives considered:

- **Raw `adb`** (`screencap`, `input tap x y`, `uiautomator dump`). It works today with
  no install, but coordinates are brittle and the XML dump is large. Fine as a
  fallback, not as the loop.
- **Maestro alone.** Excellent for repeatable flows (layer 4), but an agent exploring a
  new screen needs to look first, and Maestro is a test runner, not a viewer.
- **Appium / Detox.** Heavier, aimed at hand-written suites, and Detox needs native
  test builds. Not worth it for one app this size.

### 4. Getting new code onto the device: a dev-client build plus Metro (recommended)

Three ways, from slowest to fastest feedback:

| Way | When to use | Loop time |
| --- | --- | --- |
| Release APK (`npm run build:apk` + `install:apk`, the current loop) | Final check of what ships: JS embedded, prod Convex baked in | Minutes per change |
| Expo Go (what the README mentions today) | A quick look at JS only. It runs one Expo SDK at a time, so it breaks when the store app moves past SDK 57, and its native modules and config are Expo Go's, not this app's (no splash, icon, scheme or package of our own) | Seconds, but not the real app |
| **Development build** (`expo-dev-client`) + Metro | Day-to-day work: install once, then every JS change hot-reloads in about a second | Seconds |

The development build is built once, either locally (`npx expo run:android` with the
SDK that is already here; needs `ANDROID_HOME=~/Android/Sdk` and a first
`expo prebuild`, and the generated `android/` stays out of git) or by EAS in the
cloud (`eas build -p android --profile development`; the free plan has a monthly
build quota and a queue). It only needs rebuilding when a native dependency or
`app.json` changes. On a USB phone or an emulator, `adb reverse tcp:8081 tcp:8081`
lets it reach Metro without Wi-Fi.

**One change to make first:** the development build and the release APK both use
the package `com.endlessai.quiz`, and they are signed differently, so installing one
removes the other (and its local progress). Give the dev variant its own id
(`com.endlessai.quiz.dev`, name "Endless AI (dev)") through an `app.config.ts` keyed
on an env var such as `APP_VARIANT=development`. Then the phone can hold both, and
the dev build can point at the dev Convex deployment (`careful-salmon-552`) while
the release one stays on prod, which is the rule in `docs/deployment.md`.

## Repeatable checks (later, after the loop works)

Once agents can drive the app, the open "no automated UI coverage" gap can close the
same way the web did:

1. Save the main flows (first launch, answer and reveal, Next, offline play,
   sign-in screen) as Maestro YAML under `apps/mobile/e2e/`, exported from
   `agent-device` runs and cleaned up by hand.
2. Run them locally against the emulator with a script (`npm run test:native`).
3. Optionally, run them in CI on an emulator (GitHub-hosted Linux runners have KVM;
   `reactivecircus/android-emulator-runner`) against a release build pointed at no
   backend, like the web's guest path. That adds a slow job (about 10-15 min), so it
   would run on `apps/mobile/**` and shared-core changes only, not every PR.

## Proposed plan

| Step | What | Who | Notes |
| --- | --- | --- | --- |
| 0 | Install scrcpy (`sudo pacman -S scrcpy`) | Owner, or an agent with the sudo password | Owner's view of phone and emulator |
| 1 | Turn on Device hub + Agent device access in T3 Code | **Owner only** | Settings → Integrations → Devices |
| 2 | Install the emulator and one Android 16 `google_apis` x86_64 image, create an AVD `endless-pixel`; set `ANDROID_HOME` | Agent | about 3 GB; `sdkmanager` is already here |
| 3 | `npm i -g agent-device`, check it sees the emulator and the phone | Agent | |
| 4 | `app.config.ts` with a `.dev` variant, build the development client locally, install it on the emulator (and on the phone, beside the release APK) | Agent, one PR | Needs the decision on local vs EAS build |
| 5 | Write the how-to: this file becomes "Android dev loop", linked from `AGENTS.md` and `apps/mobile/README.md`; brief template for UI tasks gets "attach emulator screenshots" | Agent | |
| 6 | First Maestro flows + `npm run test:native` | Agent, one PR | Closes part of the parity gap |
| 7 | (Optional) CI emulator job | Agent, later | Only if the flows prove stable |

## Decisions for the owner

1. **Emulator for agents, phone for you?** Or should agents also use the phone by
   default (faster to start, but it is your personal device and needs to stay
   unlocked)?
2. **Development build: local or EAS?** Local needs no account or quota and the SDK is
   here; EAS needs no Gradle on the laptop but queues and counts against the free
   plan.
3. **A separate `.dev` app id** so dev and release builds live side by side: yes or no?
4. **Device hub:** will you turn on Agent device access in T3 Code (step 1)?
5. **Repeatable flows in CI** (step 7): worth a 10-15 min job on app changes, or local only?
