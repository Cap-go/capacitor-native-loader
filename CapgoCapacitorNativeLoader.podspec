require 'json'

package = JSON.parse(File.read(File.join(__dir__, 'package.json')))

Pod::Spec.new do |s|
  s.name = 'CapgoCapacitorNativeLoader'
  s.version = package['version']
  s.summary = package['description']
  s.license = package['license']
  s.homepage = package['repository']['url']
  s.author = package['author']
  s.source = { :git => package['repository']['url'], :tag => s.version.to_s }
  s.default_subspec = 'Core'
  s.subspec 'Core' do |core|
    core.source_files = 'ios/Sources/**/*.{swift,h,m,c,cc,mm,cpp}'
  end
  s.subspec 'Surface' do |surface|
    surface.dependency 'CapgoCapacitorNativeLoader/Core'
    surface.dependency 'CapgoCapacitorNativeSurface', '~> 9.1'
  end
  s.ios.deployment_target = '16.0'
  s.dependency 'Capacitor'
  s.dependency 'lottie-ios', '~> 4.6'
  s.swift_version = '5.1'
end
