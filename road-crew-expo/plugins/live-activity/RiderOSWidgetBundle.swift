import SwiftUI
import WidgetKit

/// The extension's entry point. One widget: the ride Live Activity.
///
/// Copied into ios/RiderOSWidget/ by plugins/withLiveActivity.js; edit it here,
/// not there, because prebuild overwrites the generated copy.
@main
struct RiderOSWidgetBundle: WidgetBundle {
  var body: some Widget {
    RideLiveActivity()
  }
}
