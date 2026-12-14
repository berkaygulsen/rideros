// iOS: the lock screen / Dynamic Island Live Activity for a running ride.
//
// Three jobs, all of which have to survive `expo prebuild --clean`:
//   1. NSSupportsLiveActivities in the app's Info.plist. Without it ActivityKit
//      refuses every request at runtime, silently.
//   2. Copy the widget's Swift sources into ios/RiderOSWidget/. The
//      ActivityAttributes file is copied out of the native module rather than
//      kept twice: ActivityKit pairs the app and the extension by type name and
//      decodes the state across process boundaries, so the two declarations
//      must be the same text, not merely similar.
//   3. Add the widget extension target to the Xcode project and embed it in the
//      app.
//
// Written against @expo/config-plugins' withXcodeProject rather than pulled in
// from @bacons/expo-apple-targets: that package is not reachable from this
// machine's npm registry, and the repo's other three plugins are plain
// CommonJS with no dependencies of their own. This keeps that property.
const fs = require('node:fs');
const path = require('node:path');
const {
  withDangerousMod,
  withInfoPlist,
  withPlugins,
  withXcodeProject,
} = require('expo/config-plugins');

/** Target, product and folder name of the widget extension. */
const TARGET = 'RiderOSWidget';

/** ActivityContent and the 16.2 Activity API; anything older gets no target. */
const DEPLOYMENT_TARGET = '16.2';

/** Copied into ios/RiderOSWidget/, in this order, and compiled by the target. */
const SOURCES = [
  // The shared shape. Canonical copy lives with the native module.
  'modules/rider-live-activity/ios/RideActivityAttributes.swift',
  'plugins/live-activity/RiderOSWidgetBundle.swift',
  'plugins/live-activity/RideLiveActivity.swift',
];

const INFO_PLIST = 'plugins/live-activity/Info.plist';

function withLiveActivityInfoPlist(config) {
  return withInfoPlist(config, (mod) => {
    mod.modResults.NSSupportsLiveActivities = true;
    // The ride updates on the location task's cadence, not once a minute. The
    // key does not lift the system's budget, it tells iOS to expect the traffic
    // and gives the rider a switch for it in Settings.
    mod.modResults.NSSupportsLiveActivitiesFrequentUpdates = true;
    return mod;
  });
}

function withWidgetSources(config) {
  return withDangerousMod(config, [
    'ios',
    (cfg) => {
      const { projectRoot, platformProjectRoot } = cfg.modRequest;
      const destination = path.join(platformProjectRoot, TARGET);
      fs.mkdirSync(destination, { recursive: true });

      for (const relative of [...SOURCES, INFO_PLIST]) {
        const source = path.join(projectRoot, relative);
        if (!fs.existsSync(source)) {
          throw new Error(`Missing ${source}; the ${TARGET} target cannot be generated.`);
        }
        fs.copyFileSync(source, path.join(destination, path.basename(relative)));
      }
      return cfg;
    },
  ]);
}

function withWidgetTarget(config) {
  return withXcodeProject(config, (cfg) => {
    const project = cfg.modResults;
    // Prebuild without --clean keeps the existing project; adding the target
    // twice would produce two extensions with the same bundle id.
    if (project.pbxTargetByName(TARGET)) {
      return cfg;
    }

    const bundleIdentifier = cfg.ios?.bundleIdentifier;
    if (!bundleIdentifier) {
      throw new Error('ios.bundleIdentifier is required to name the widget extension.');
    }

    // The widget's own group, hung off the project root next to RiderOS.
    const group = project.addPbxGroup([], TARGET, TARGET);
    const groups = project.hash.project.objects.PBXGroup;
    for (const key of Object.keys(groups)) {
      // The root group is the only one with neither a name nor a path.
      if (groups[key].name === undefined && groups[key].path === undefined) {
        project.addToPbxGroup(group.uuid, key);
      }
    }

    // Expo's template has no extensions, so it ships without these two
    // sections. xcode's addTargetDependency checks for them and does nothing at
    // all when they are missing, which would leave the app embedding an .appex
    // that nothing ever builds.
    const objects = project.hash.project.objects;
    objects.PBXTargetDependency = objects.PBXTargetDependency ?? {};
    objects.PBXContainerItemProxy = objects.PBXContainerItemProxy ?? {};

    // Creates the target, embeds the .appex in the app and makes the app depend
    // on it, so a plain `xcodebuild` of the app builds the widget too.
    const target = project.addTarget(TARGET, 'app_extension', TARGET, `${bundleIdentifier}.widget`);

    project.addBuildPhase([], 'PBXSourcesBuildPhase', 'Sources', target.uuid);
    project.addBuildPhase([], 'PBXResourcesBuildPhase', 'Resources', target.uuid);
    project.addBuildPhase([], 'PBXFrameworksBuildPhase', 'Frameworks', target.uuid);

    for (const relative of SOURCES) {
      // Basename only: the group already carries the RiderOSWidget path, and
      // Xcode joins the two.
      project.addSourceFile(path.basename(relative), { target: target.uuid }, group.uuid);
    }

    applyBuildSettings(project, target, cfg, bundleIdentifier);
    return cfg;
  });
}

/**
 * xcode's addTarget writes a placeholder configuration; replace it with one
 * that points at our Info.plist, signs with the app's team and refuses to build
 * on anything older than ActivityKit's 16.2.
 */
function applyBuildSettings(project, target, cfg, bundleIdentifier) {
  const settings = {
    CLANG_ENABLE_MODULES: 'YES',
    CODE_SIGN_STYLE: 'Automatic',
    // The App Store rejects an extension whose version differs from the app's.
    CURRENT_PROJECT_VERSION: cfg.ios?.buildNumber ?? '1',
    MARKETING_VERSION: cfg.version ?? '1.0.0',
    GENERATE_INFOPLIST_FILE: 'NO',
    INFOPLIST_FILE: `${TARGET}/Info.plist`,
    IPHONEOS_DEPLOYMENT_TARGET: DEPLOYMENT_TARGET,
    LD_RUNPATH_SEARCH_PATHS:
      '"$(inherited) @executable_path/Frameworks @executable_path/../../Frameworks"',
    PRODUCT_BUNDLE_IDENTIFIER: `${bundleIdentifier}.widget`,
    PRODUCT_NAME: '"$(TARGET_NAME)"',
    // An extension is embedded in the app, never installed beside it.
    SKIP_INSTALL: 'YES',
    SWIFT_VERSION: '5.9',
    TARGETED_DEVICE_FAMILY: '1',
  };

  const team = getAppBuildSetting(project, 'DEVELOPMENT_TEAM');
  if (team) {
    settings.DEVELOPMENT_TEAM = team;
  }

  const configurations = project.pbxXCBuildConfigurationSection();
  const list =
    project.hash.project.objects.XCConfigurationList[target.pbxNativeTarget.buildConfigurationList];
  for (const entry of list.buildConfigurations) {
    Object.assign(configurations[entry.value].buildSettings, settings);
  }
}

/** Reads a setting off the app target so the widget inherits the same answer. */
function getAppBuildSetting(project, name) {
  const configurations = project.pbxXCBuildConfigurationSection();
  for (const key of Object.keys(configurations)) {
    const settings = configurations[key]?.buildSettings;
    if (settings?.PRODUCT_NAME === 'RiderOS' || settings?.PRODUCT_NAME === '"RiderOS"') {
      if (settings[name]) {
        return settings[name];
      }
    }
  }
  return undefined;
}

module.exports = function withLiveActivity(config) {
  return withPlugins(config, [withLiveActivityInfoPlist, withWidgetSources, withWidgetTarget]);
};
