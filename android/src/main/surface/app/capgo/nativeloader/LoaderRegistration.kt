package app.capgo.nativeloader

import android.content.Context
import app.capgo.nativesurface.core.NativeSurfaceManager
import app.capgo.nativesurface.core.NativeSurfaceRegistry
import app.capgo.nativesurface.plugin.CapacitorNativeSurfacePlugin
import com.getcapacitor.Bridge

internal fun registerLoaderSurfaces(context: Context?, bridge: Bridge?) {
    // Apps turn this on with plugins.NativeLoader.nativeSurface; they never register NativeSurface themselves.
    CapacitorNativeSurfacePlugin.ensureRegistered(bridge)
    context?.let { NativeSurfaceManager.setApplicationContext(it) }
    NativeSurfaceRegistry.registerProducer("native-loader") { NativeLoaderSurfaceProducer() }
    NativeSurfaceRegistry.registerViewProvider(NativeLoaderViewProvider())
}
