const { withAndroidManifest } = require("@expo/config-plugins");

// Autolinked Firebase libraries are still in the APK. Disable collection
// before their content providers run, including in a background process.
module.exports = (config) => withAndroidManifest(config, (mod) => {
  const manifest = mod.modResults.manifest;
  const application = manifest.application[0];
  manifest.$["xmlns:tools"] = "http://schemas.android.com/tools";
  const metadata = application["meta-data"] ??= [];
  for (const [key, value] of Object.entries({
    firebase_analytics_collection_deactivated: true,
    firebase_analytics_collection_enabled: false,
    firebase_data_collection_default_enabled: false,
    firebase_messaging_auto_init_enabled: false,
    google_analytics_adid_collection_enabled: false,
    google_analytics_ssaid_collection_enabled: false,
    google_analytics_automatic_screen_reporting_enabled: false,
  })) {
    metadata.push({
      $: { "android:name": key, "android:value": String(value), "tools:replace": "android:value" },
    });
  }
  return mod;
});
