import ExpoModulesCore

#if canImport(ActivityKit)
  import ActivityKit
#endif

/// `start` / `update` / `end` for the ride Live Activity.
///
/// Every function is total: it answers `false` instead of throwing when
/// ActivityKit is missing, the OS is older than 16.2, the rider has Live
/// Activities switched off, or the system refuses the request. The JS wrapper
/// (src/lib/live-activity.ts) leans on that — a ride must never fall over
/// because a lock-screen decoration did.
public final class RiderLiveActivityModule: Module {
  public func definition() -> ModuleDefinition {
    Name("RiderLiveActivity")

    Function("isSupported") { () -> Bool in
      #if canImport(ActivityKit)
        if #available(iOS 16.2, *) {
          return RideActivity.enabled
        }
      #endif
      return false
    }

    AsyncFunction("start") { (title: String) -> Bool in
      #if canImport(ActivityKit)
        if #available(iOS 16.2, *) {
          return await RideActivity.start(title: title)
        }
      #endif
      return false
    }

    AsyncFunction("update") {
      (elapsedSeconds: Double, distanceM: Double, spreadM: Double, sos: Bool) -> Bool in
      #if canImport(ActivityKit)
        if #available(iOS 16.2, *) {
          return await RideActivity.update(
            elapsedSeconds: elapsedSeconds,
            distanceM: distanceM,
            spreadM: spreadM,
            sos: sos
          )
        }
      #endif
      return false
    }

    AsyncFunction("end") { () -> Bool in
      #if canImport(ActivityKit)
        if #available(iOS 16.2, *) {
          return await RideActivity.end()
        }
      #endif
      return false
    }
  }
}

#if canImport(ActivityKit)

  /// The one activity this app ever runs, and the bookkeeping around it.
  ///
  /// Main-actor bound because ActivityKit is happiest there and the calls
  /// arrive off whatever queue the Expo module ran on.
  @available(iOS 16.2, *)
  @MainActor
  enum RideActivity {
    private static var current: Activity<RideActivityAttributes>?

    /// The instant the ride started, held across updates.
    ///
    /// JS sends whole elapsed seconds at an arbitrary phase, so recomputing
    /// `now - elapsed` on every update would jitter the anchor by up to a
    /// second and make the lock-screen clock stutter. Keep the first answer and
    /// only re-anchor when it has genuinely drifted.
    private static var startedAt: Date?

    /// Past this the system greys the activity out rather than presenting a
    /// stale ride as current. Comfortably longer than the location cadence.
    private static let staleAfter: TimeInterval = 120

    /// False when the rider has turned Live Activities off for this app.
    /// Nonisolated so the synchronous `isSupported` can ask without hopping
    /// actors; ActivityAuthorizationInfo is safe to read from anywhere.
    nonisolated static var enabled: Bool {
      ActivityAuthorizationInfo().areActivitiesEnabled
    }

    static func start(title: String) async -> Bool {
      // One ride, one activity: clear anything a previous ride or a force-kill
      // left on the lock screen.
      _ = await end()
      guard enabled else {
        return false
      }
      let now = Date()
      startedAt = now
      do {
        current = try Activity.request(
          attributes: RideActivityAttributes(title: title),
          content: ActivityContent(
            state: RideActivityAttributes.ContentState(
              startedAt: now,
              distanceM: 0,
              spreadM: 0,
              sos: false
            ),
            staleDate: now.addingTimeInterval(staleAfter)
          )
        )
        return true
      } catch {
        // Denied, throttled, or the target is missing from this build. Nothing
        // here is worth interrupting a ride for.
        return false
      }
    }

    static func update(
      elapsedSeconds: Double,
      distanceM: Double,
      spreadM: Double,
      sos: Bool
    ) async -> Bool {
      // After a relaunch the handle is gone but the activity is still running.
      guard let activity = current ?? Activity<RideActivityAttributes>.activities.first else {
        return false
      }
      current = activity

      let now = Date()
      let implied = now.addingTimeInterval(-max(0, elapsedSeconds))
      if startedAt == nil || abs(startedAt!.timeIntervalSince(implied)) > 2 {
        startedAt = implied
      }

      await activity.update(
        ActivityContent(
          state: RideActivityAttributes.ContentState(
            startedAt: startedAt ?? implied,
            distanceM: max(0, distanceM),
            spreadM: max(0, spreadM),
            sos: sos
          ),
          staleDate: now.addingTimeInterval(staleAfter)
        )
      )
      return true
    }

    static func end() async -> Bool {
      var ended = false
      if let activity = current {
        current = nil
        await activity.end(nil, dismissalPolicy: .immediate)
        ended = true
      }
      // A force-kill leaves the activity running with nothing holding it; the
      // next launch finds it here and clears it.
      for activity in Activity<RideActivityAttributes>.activities {
        await activity.end(nil, dismissalPolicy: .immediate)
        ended = true
      }
      startedAt = nil
      return ended
    }
  }

#endif
