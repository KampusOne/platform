const {
  withAndroidManifest,
  withMainApplication,
  withDangerousMod,
  withAppBuildGradle,
} = require("@expo/config-plugins");
const path = require("node:path");
const fs = require("node:fs");

module.exports = function voice(config) {
  if (process.env.KAMPUS_VOICE_NATIVE === "off") return config;
  config = withAndroidManifest(config, (mod) => {
    const manifest = mod.modResults.manifest;
    const app = manifest.application[0];
    manifest["uses-permission"] ??= [];
    for (const perm of [
      "RECORD_AUDIO",
      "MODIFY_AUDIO_SETTINGS",
      "FOREGROUND_SERVICE",
      "FOREGROUND_SERVICE_MICROPHONE",
      "POST_NOTIFICATIONS",
      "VIBRATE",
      "USE_FULL_SCREEN_INTENT",
      "WAKE_LOCK",
    ]) {
      const key = "android.permission." + perm;
      if (!manifest["uses-permission"].some((p) => p.$["android:name"] === key))
        manifest["uses-permission"].push({ $: { "android:name": key } });
    }
    function add(type, name, attributes = {}, extras = {}) {
      const rows = (app[type] ??= []);
      if (!rows.some((row) => row.$["android:name"] === name))
        rows.push({
          $: {
            "android:name": name,
            ...(attributes["tools:node"] === "remove" ? {} : { "android:exported": "false" }),
            ...attributes,
          },
          ...extras,
        });
    }
    // Remove capture capabilities from the LiveKit library manifest. The app's
    // separate image picker is unaffected by these scoped manifest directives.
    manifest.$["xmlns:tools"] = "http://schemas.android.com/tools";
    for (const perm of ["FOREGROUND_SERVICE_MEDIA_PROJECTION", "CAMERA"]) {
      const key = "android.permission." + perm;
      if (!manifest["uses-permission"].some((p) => p.$["android:name"] === key))
        manifest["uses-permission"].push({
          $: { "android:name": key, "tools:node": "remove", "tools:selector": "io.livekit.android" },
        });
    }
    add("service", "io.livekit.android.room.track.screencapture.ScreenCaptureService", {
      "tools:node": "remove",
    });
    // Keep Expo's normal token refresh and notification handling by subclassing its service.
    add(
      "service",
      "app.kampusone.voice.VoiceMessaging",
      {},
      {
        "intent-filter": [
          {
            $: { "android:priority": "1" },
            action: [{ $: { "android:name": "com.google.firebase.MESSAGING_EVENT" } }],
          },
        ],
      },
    );
    add("service", "app.kampusone.voice.VoiceService", {
      "android:foregroundServiceType": "microphone",
      "android:stopWithTask": "true",
    });
    add("activity", "app.kampusone.voice.IncomingActivity", {
      "android:excludeFromRecents": "true",
      "android:showWhenLocked": "true",
      "android:turnScreenOn": "true",
      "android:taskAffinity": "",
      "android:theme": "@android:style/Theme.Material.NoActionBar",
    });
    return mod;
  });
  config = withMainApplication(config, (mod) => {
    const k = "PackageList(this).packages.apply {";
    const registration = "add(app.kampusone.voice.VoicePackage())";
    if (!mod.modResults.contents.includes(registration)) {
      if (!mod.modResults.contents.includes(k))
        throw new Error("VoicePackage needs the Expo Kotlin MainApplication template");
      mod.modResults.contents = mod.modResults.contents.replace(k, k + "\n              " + registration);
    }
    return mod;
  });
  config = withAppBuildGradle(config, (mod) => {
    if (!mod.modResults.contents.includes("io.livekit:livekit-android:")) {
      mod.modResults.contents +=
        "\ndependencies {\n  implementation 'io.livekit:livekit-android:2.32.0'\n  implementation 'com.google.firebase:firebase-messaging:25.0.1'\n  implementation 'androidx.core:core:1.17.0'\n  implementation 'org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2'\n}\n";
    }
    return mod;
  });
  return withDangerousMod(config, [
    "android",
    async (mod) => {
      const dir = path.join(mod.modRequest.platformProjectRoot, "app/src/main/java/app/kampusone/voice");
      fs.mkdirSync(dir, { recursive: true });
      for (const src of fs.readdirSync(path.join(__dirname, "kampus-voice")).filter((n) => n.endsWith(".kt"))) {
        fs.copyFileSync(path.join(__dirname, "kampus-voice", src), path.join(dir, src));
      }
      // Native call notifications can run before React starts. Package the same small
      // offline portraits as ProfileAvatar, with no remote image fetch on the lock screen.
      const portraits = fs.readFileSync(path.join(mod.modRequest.projectRoot, "src/lib/student-portraits.ts"), "utf8");
      const dest = path.join(mod.modRequest.platformProjectRoot, "app/src/main/assets/call-portraits");
      fs.mkdirSync(dest, { recursive: true });
      for (const [, id, encoded] of portraits.matchAll(/id:\s*(\d+),[^\n]*?data:image\/png;base64,([a-zA-Z0-9+/=]+)/g)) {
        fs.writeFileSync(path.join(dest, id + ".png"), Buffer.from(encoded, "base64"));
      }
      return mod;
    },
  ]);
};
