plugins { id("com.android.application") version "9.5.3" }
android {
    namespace = "uk.org.netscope.testclient"
    compileSdk = 36
    defaultConfig {
        minSdk = 29
        targetSdk = 36
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }
    flavorDimensions += "client"
    productFlavors {
        for (client in listOf("a", "b")) create(client) {
            dimension = "client"
            applicationIdSuffix = ".$client"
            manifestPlaceholders["label"] = "AAA Test " + client.uppercase()
        }
    }
}

dependencies { androidTestImplementation("androidx.test:runner:1.7.0") }
