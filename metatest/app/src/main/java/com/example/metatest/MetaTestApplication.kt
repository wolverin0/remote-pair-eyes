package com.example.metatest

import android.app.Application
import android.util.Log
import com.meta.wearable.dat.core.Wearables

class MetaTestApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        // Initialize the Meta Wearables DAT SDK
        Wearables.initialize(this)
        Log.d("MetaTestApp", "Wearables SDK initialized")
    }
}
