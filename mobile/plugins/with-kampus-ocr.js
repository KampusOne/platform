const { withAppBuildGradle, withDangerousMod, withMainApplication } = require("@expo/config-plugins");
const path = require("node:path");
const fs = require("node:fs");

module.exports = function onDeviceOcr(config) {
  config = withMainApplication(config, (mod) => {
    const anchor = "PackageList(this).packages.apply {";
    const registration = "add(app.kampusone.ocr.KampusOcrPackage())";
    const main = mod.modResults.contents;
    if (!main.includes(registration)) {
      if (!main.includes(anchor)) throw new Error("KampusOcrPackage needs the Expo Kotlin application template");
      mod.modResults.contents = main.replace(anchor, anchor + "\n              " + registration);
    }
    return mod;
  });
  config = withAppBuildGradle(config, (mod) => {
    // Bundled Latin model so the first scan does not depend on a Play Services download.
    if (!mod.modResults.contents.includes("com.google.mlkit:text-recognition:")) {
      mod.modResults.contents += "\ndependencies {\n  implementation 'com.google.mlkit:text-recognition:16.0.1'\n}\n";
    }
    return mod;
  });
  return withDangerousMod(config, ["android", async (mod) => {
    const dir = path.join(mod.modRequest.platformProjectRoot, "app/src/main/java/app/kampusone/ocr");
    fs.mkdirSync(dir, { recursive: true });
    for (const name of ["KampusOcrModule.java", "KampusOcrPackage.java"]) {
      fs.copyFileSync(path.join(__dirname, "kampus-ocr", name), path.join(dir, name));
    }
    return mod;
  }]);
};
