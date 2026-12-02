package com.lorcanacollector.ocr

import com.facebook.react.module.annotations.ReactModule
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.annotations.ReactProp

@ReactModule(name = LiveOcrPreviewManager.REACT_CLASS)
class LiveOcrPreviewManager : SimpleViewManager<LiveOcrPreviewView>() {
    companion object {
        const val REACT_CLASS = "LiveOcrPreview"
    }

    private var previewModule: PreviewModule? = null

    fun setPreviewModule(module: PreviewModule) {
        previewModule = module
    }

    override fun getName(): String {
        return REACT_CLASS
    }

    override fun createViewInstance(reactContext: ThemedReactContext): LiveOcrPreviewView {
        return LiveOcrPreviewView(reactContext, previewModule)
    }

    @ReactProp(name = "isActive")
    fun setIsActive(view: LiveOcrPreviewView, isActive: Boolean) {
        view.setIsActive(isActive)
    }

    override fun getExportedCustomBubblingEventTypeConstants(): MutableMap<String, Any> {
        return mutableMapOf()
    }

    override fun onDropViewInstance(view: LiveOcrPreviewView) {
        view.releasePreview()
        super.onDropViewInstance(view)
    }
}
