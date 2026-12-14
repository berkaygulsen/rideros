import ActivityKit
import SwiftUI
import WidgetKit

/// The lock screen and Dynamic Island faces of a running ride.
///
/// Copied into ios/RiderOSWidget/ by plugins/withLiveActivity.js; edit it here,
/// not there, because prebuild overwrites the generated copy.
///
/// It shows the same three figures as the in-app HUD
/// (src/components/ride/LiveHud.tsx) under the same Turkish labels, so a rider
/// glancing at a locked phone reads the numbers they already know.
struct RideLiveActivity: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: RideActivityAttributes.self) { context in
      LockScreenView(title: context.attributes.title, state: context.state)
        .activityBackgroundTint(context.state.sos ? Palette.danger.opacity(0.22) : Palette.bg)
        .activitySystemActionForegroundColor(Palette.text)
    } dynamicIsland: { context in
      DynamicIsland {
        DynamicIslandExpandedRegion(.leading) {
          Stat(label: "SÜRE", sos: context.state.sos) {
            ElapsedText(startedAt: context.state.startedAt)
          }
        }
        DynamicIslandExpandedRegion(.trailing) {
          Stat(label: "MESAFE", sos: context.state.sos) {
            Text(distanceLabel(context.state.distanceM))
          }
        }
        DynamicIslandExpandedRegion(.center) {
          RideTitle(title: context.attributes.title, sos: context.state.sos)
        }
        DynamicIslandExpandedRegion(.bottom) {
          Stat(label: "YAYILIM", sos: context.state.sos) {
            Text(distanceLabel(context.state.spreadM))
          }
        }
      } compactLeading: {
        // The two figures that decide whether a rider has to do anything:
        // how long they have been out, and whether the group is still a group.
        ElapsedText(startedAt: context.state.startedAt)
          .font(.system(size: 13, weight: .medium, design: .monospaced))
          .foregroundStyle(context.state.sos ? Palette.danger : Palette.text)
          .frame(maxWidth: 52)
      } compactTrailing: {
        Text(distanceLabel(context.state.spreadM))
          .font(.system(size: 13, weight: .medium, design: .monospaced))
          .foregroundStyle(spreadTint(context.state))
      } minimal: {
        Image(systemName: context.state.sos ? "exclamationmark.triangle.fill" : "location.north.fill")
          .foregroundStyle(context.state.sos ? Palette.danger : Palette.accent)
      }
      .keylineTint(context.state.sos ? Palette.danger : Palette.accent)
    }
  }
}

// MARK: - Lock screen

private struct LockScreenView: View {
  let title: String
  let state: RideActivityAttributes.ContentState

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      RideTitle(title: title, sos: state.sos)
      HStack(alignment: .top, spacing: 8) {
        Tile(label: "SÜRE", sos: state.sos) { ElapsedText(startedAt: state.startedAt) }
        Tile(label: "MESAFE", sos: state.sos) { Text(distanceLabel(state.distanceM)) }
        Tile(label: "YAYILIM", sos: state.sos, tint: spreadTint(state)) {
          Text(distanceLabel(state.spreadM))
        }
      }
    }
    .padding(16)
  }
}

/// The ride's name, with the SOS badge that turns the whole activity red.
private struct RideTitle: View {
  let title: String
  let sos: Bool

  var body: some View {
    HStack(spacing: 8) {
      Circle()
        .fill(sos ? Palette.danger : Palette.success)
        .frame(width: 8, height: 8)
      Text(title)
        .font(.system(size: 15, weight: .semibold))
        .foregroundStyle(Palette.text)
        .lineLimit(1)
      if sos {
        Text("SOS")
          .font(.system(size: 11, weight: .bold, design: .monospaced))
          .foregroundStyle(Palette.danger)
          .padding(.horizontal, 6)
          .padding(.vertical, 2)
          .background(Palette.danger.opacity(0.18), in: Capsule())
      }
      Spacer(minLength: 0)
    }
  }
}

/// One figure over its label, boxed — the lock-screen echo of LiveHud's tiles.
private struct Tile<Value: View>: View {
  let label: String
  let sos: Bool
  var tint: Color?
  @ViewBuilder let value: Value

  var body: some View {
    VStack(alignment: .leading, spacing: 5) {
      Text(label)
        .font(.system(size: 9, weight: .medium, design: .monospaced))
        .foregroundStyle(Palette.muted)
      value
        .font(.system(size: 17, weight: .medium, design: .monospaced))
        .foregroundStyle(sos ? Palette.danger : (tint ?? Palette.text))
        .lineLimit(1)
        .minimumScaleFactor(0.7)
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding(.vertical, 8)
    .padding(.horizontal, 10)
    .background(Palette.surface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
  }
}

/// The same pairing without the box, for the Dynamic Island's tighter regions.
private struct Stat<Value: View>: View {
  let label: String
  let sos: Bool
  @ViewBuilder let value: Value

  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(label)
        .font(.system(size: 9, weight: .medium, design: .monospaced))
        .foregroundStyle(Palette.muted)
      value
        .font(.system(size: 16, weight: .medium, design: .monospaced))
        .foregroundStyle(sos ? Palette.danger : Palette.text)
        .lineLimit(1)
        .minimumScaleFactor(0.7)
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }
}

/// Counts up on its own between updates: the system owns this clock, so it
/// keeps ticking when the app is not given the budget to push new content.
private struct ElapsedText: View {
  let startedAt: Date

  var body: some View {
    Text(timerInterval: startedAt...Date.distantFuture, countsDown: false)
      .monospacedDigit()
  }
}

// MARK: - Formatting

/// Mirrors the metric branch of src/lib/format.ts: metres below a kilometre,
/// otherwise kilometres to one decimal. Metric only — a widget has no access to
/// the rider's unit preference.
private func distanceLabel(_ metres: Double) -> String {
  let safe = max(0, metres)
  if safe < 1000 {
    return "\(Int(safe.rounded())) m"
  }
  return String(format: "%.1f km", safe / 1000)
}

/// Past this far apart the group has strung out, and the figure goes amber —
/// the same threshold LAGGING_M uses in src/lib/rider-rows.ts.
private let stretchedM: Double = 1500

private func spreadTint(_ state: RideActivityAttributes.ContentState) -> Color {
  if state.sos {
    return Palette.danger
  }
  return state.spreadM > stretchedM ? Palette.accent : Palette.text
}

// MARK: - Colours

/// Straight from src/theme/tokens.ts. A widget target cannot import the JS
/// theme, so these are the one place the hex values are repeated; keep them in
/// step by hand.
private enum Palette {
  static let bg = Color(hex: 0x0B0D10)
  static let surface = Color(hex: 0x14181F)
  static let text = Color(hex: 0xF4F6F8)
  static let muted = Color(hex: 0x9AA3B2)
  static let accent = Color(hex: 0xFF6A00)
  static let danger = Color(hex: 0xFF3B30)
  static let success = Color(hex: 0x3DDC97)
}

extension Color {
  fileprivate init(hex: UInt32) {
    self.init(
      .sRGB,
      red: Double((hex >> 16) & 0xFF) / 255,
      green: Double((hex >> 8) & 0xFF) / 255,
      blue: Double(hex & 0xFF) / 255,
      opacity: 1
    )
  }
}
