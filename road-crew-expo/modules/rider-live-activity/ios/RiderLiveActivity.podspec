Pod::Spec.new do |s|
  s.name           = 'RiderLiveActivity'
  s.version        = '1.0.0'
  s.summary        = 'Live Activity control for a running ride.'
  s.description    = 'Starts, updates and ends the lock screen / Dynamic Island activity for a ride.'
  s.license        = 'UNLICENSED'
  s.author         = 'Rider OS'
  s.homepage       = 'https://rideros.com.tr'
  # Matches the app target. Everything ActivityKit is guarded at 16.2 in Swift.
  s.platforms      = { :ios => '15.1' }
  # async/await in the module needs more than the app target's Swift 5.0.
  s.swift_version  = '5.9'
  s.source         = { git: 'https://github.com/rideros/rider-os.git' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }

  s.source_files = '**/*.{h,m,swift}'
end
