package app.capgo.nativeloader

import android.content.Context
import app.capgo.nativesurface.core.NativeSurfaceManager
import app.capgo.nativesurface.core.NativeSurfaceRegistry

internal fun registerLoaderSurfaces(context: Context?) {
    context?.let { NativeSurfaceManager.setApplicationContext(it) }
    NativeSurfaceRegistry.registerProducer("native-loader") { NativeLoaderSurfaceProducer() }
    NativeSurfaceRegistry.registerViewProvider(NativeLoaderViewProvider())
}
