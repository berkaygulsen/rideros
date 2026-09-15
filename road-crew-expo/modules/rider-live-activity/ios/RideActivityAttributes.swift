import Foundation

#if canImport(ActivityKit)
  import ActivityKit

  /// What ActivityKit carries between the app and the widget extension.
  ///
  /// This file is the single source of truth for that shape:
  /// plugins/withLiveActivity.js copies it verbatim into the generated widget
  /// target at prebuild time, so the two binaries cannot drift apart.
  /// ActivityKit pairs the app's `Activity.request` with the extension's
  /// `ActivityConfiguration` by the *unqualified* type name, which is why the
  /// name must never be changed on one side alone.
  @available(iOS 16.2, *)
  struct RideActivityAttributes: ActivityAttributes {
    /// Everything that moves while the ride runs.
    public struct ContentState: Codable, Hashable {
      /// When the ride started.
      ///
      /// JavaScript sends elapsed seconds (the figure the in-app HUD shows);
      /// the native module turns it into a fixed instant so the lock screen can
      /// run its own clock between updates. A Live Activity is given a limited
      /// update budget and a rider's phone is usually in a tank bag with the
      /// screen off — a hard-coded "12:04" would sit there frozen and lying.
      var startedAt: Date
      /// The rider's own distance so far, in metres.
      var distanceM: Double
      /// Front rider to back rider, in metres.
      var spreadM: Double
      /// Someone in the group pressed SOS; every presentation turns red.
      var sos: Bool
    }

    /// Fixed for the life of the activity.
    var title: String
  }
#endif
