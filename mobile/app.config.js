const fs = require("fs");
const path = require("path");

// The Android QA application must never share a session, FCM registration,
// app links or a failover API with the installed student application.
const qaOrigin = "https://kampusone-api-staging.divine-haze-54eb.workers.dev";
function isolateAndroidQA(config) {
  if (process.env.KAMPUS_STAGING_API_URL === undefined) return config;
  if (
    process.env.KAMPUS_STAGING_API_URL !== qaOrigin ||
    [process.env.EXPO_PUBLIC_API_URL, process.env.EXPO_PUBLIC_KAMPUSONE_API_URL]
      .some((value) => value && value !== qaOrigin) ||
    process.env.EXPO_PUBLIC_KAMPUSONE_API_FALLBACK_URL ||
    process.env.EXPO_PUBLIC_EAS_PROJECT_ID
  ) {
    throw new Error("QA requires the isolated KampusOne staging API without failover or EAS.");
  }
  const android = { ...config.android, package: "app.kampusone.mobile.staging", intentFilters: [] };
  const ios = { ...config.ios, bundleIdentifier: "app.kampusone.mobile.staging", associatedDomains: [] };
  delete android.googleServicesFile;
  delete ios.googleServicesFile;
  const extra = { ...config.extra, apiUrl: qaOrigin, staging: true };
  delete extra.apiFallbackUrl;
  delete extra.eas;
  return {
    ...config,
    name: "KampusOne QA",
    scheme: "kampusone-staging",
    plugins: [
      ...config.plugins.filter((plugin) =>
        !String(Array.isArray(plugin) ? plugin[0] : plugin).startsWith("@react-native-firebase/"),
      ),
      "./plugins/with-qa-isolation.js",
    ],
    android,
    ios,
    extra,
  };
}

module.exports = ({ config }) => {
  const shareOrigin = new URL(process.env.EXPO_PUBLIC_SHARE_ORIGIN || "https://kampusone.app");
  if (shareOrigin.protocol !== "https:" || !["links.kampusone.app", "kampusone.app"].includes(shareOrigin.hostname) || shareOrigin.username || shareOrigin.password || shareOrigin.port || shareOrigin.pathname !== "/" || shareOrigin.search || shareOrigin.hash) throw new Error("Configure a verified KampusOne share origin.");
  const distribution=process.env.EXPO_PUBLIC_ANDROID_DISTRIBUTION;
  if(distribution && !['play','direct'].includes(distribution))throw new Error('Unknown Android distribution.');
  const projectId = process.env.EXPO_PUBLIC_EAS_PROJECT_ID?.trim();
  const googleServicesFile =
    process.env.GOOGLE_SERVICES_JSON_PATH?.trim() || "./google-services.json";
  const googleServicesPath = path.resolve(__dirname, googleServicesFile);
  const googleServiceInfoFile =
    process.env.GOOGLE_SERVICE_INFO_PLIST_PATH?.trim() ||
    "./GoogleService-Info.plist";
  const googleServiceInfoPath = path.resolve(__dirname, googleServiceInfoFile);

  return isolateAndroidQA({
    ...config,
    plugins: [...(config.plugins || []), "expo-sharing", ["expo-media-library", { photosPermission: "Allow KampusOne to save photos you choose.", savePhotosPermission: "Allow KampusOne to save downloaded photos and videos.", granularPermissions: [] }]],
    extra: {
      ...config.extra,
      campusMapPage: require("./scripts/native-map.cjs")(),
      buildId: process.env.EXPO_PUBLIC_BUILD_ID || process.env.GITHUB_SHA || process.env.VERCEL_GIT_COMMIT_SHA || config.extra?.buildId || null,
      ...(projectId
        ? {
            eas: {
              ...(config.extra?.eas || {}),
              projectId,
            },
          }
        : {}),
    },
    ios: {
      ...config.ios,
      associatedDomains: config.ios.associatedDomains,
      ...(fs.existsSync(googleServiceInfoPath)
        ? { googleServicesFile: googleServiceInfoFile }
        : {}),
    },
    android: {
      ...config.android,
      intentFilters: config.android.intentFilters,
      ...(fs.existsSync(googleServicesPath) ? { googleServicesFile } : {}),
    },
  });
};
