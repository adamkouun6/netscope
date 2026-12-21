import java.util.zip.ZipFile

plugins {
    id("com.android.application") version "9.5.3"
    id("org.jetbrains.kotlin.plugin.compose") version "2.5.0"
}
android {
    bundle { language { enableSplit = false } }
    namespace = "uk.org.netscope"
    compileSdk { version = release(37) { minorApiLevel = 2 } }
    defaultConfig {
        applicationId = "uk.org.netscope"
        minSdk = 29
        targetSdk = 37
        manifestPlaceholders["qaLabel"] = "@string/app_name"
        versionCode = 31
        versionName = "2.7.0"
        if (providers.gradleProperty("isolatedTest").isPresent) testApplicationId = "uk.org.netscope.localqa.test"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        ndk { abiFilters += listOf("arm64-v8a", "x86_64") }
    }
    signingConfigs {
        create("release") {
            val ksPath = System.getenv("NETSCOPE_KEYSTORE")
            if (!ksPath.isNullOrBlank() && file(ksPath).exists()) {
                storeFile = file(ksPath)
                storePassword = System.getenv("NETSCOPE_STORE_PASSWORD") ?: ""
                keyAlias = System.getenv("NETSCOPE_KEY_ALIAS") ?: ""
                keyPassword = System.getenv("NETSCOPE_KEY_PASSWORD") ?: ""
            }
        }
    }
    buildTypes {
        getByName("debug") {
            if (providers.gradleProperty("isolatedTest").isPresent) applicationIdSuffix = ".mltest"
        }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            val customRelease = signingConfigs.getByName("release")
            signingConfig = customRelease
        }
    }
    buildTypes.create("qa") {
        initWith(buildTypes.getByName("release"))
        signingConfig = signingConfigs.getByName("debug")
        val preview = providers.gradleProperty("parallelQa").isPresent
        applicationIdSuffix = if (preview) ".qa27" else ".qa"
        if (preview) manifestPlaceholders["qaLabel"] = "NetScope 2.7 QA"
        matchingFallbacks += "release"
    }
    sourceSets["main"].jniLibs.directories.add("../build/native")
    androidResources { noCompress += "bin" }
    if (providers.gradleProperty("splitAbi").isPresent) {
        splits {
            abi {
                isEnable = true
                reset()
                include("arm64-v8a", "x86_64")
                isUniversalApk = true
            }
        }
    }
    buildFeatures {
        compose = true
        buildConfig = true
    }
}
val buildEngine = tasks.register<Exec>("buildEngine") {
    val source = rootProject.file("engine")
    inputs.dir(source)
    outputs.dir(rootProject.file("build/native"))
    commandLine("powershell.exe", "-NoProfile", "-File", source.resolve("build.ps1"),
        "-Sdk", androidComponents.sdkComponents.sdkDirectory.get().asFile)
}
tasks.named("preBuild") { dependsOn(buildEngine) }

tasks.matching { it.name == "validateSigningRelease" || it.name == "preReleaseBuild" }.configureEach {
    doFirst {
        check(listOf("NETSCOPE_KEYSTORE", "NETSCOPE_KEY_ALIAS", "NETSCOPE_KEY_PASSWORD", "NETSCOPE_STORE_PASSWORD")
            .all { !System.getenv(it).isNullOrBlank() }) {
            "Release signing is not configured. Use assembleQa for device tests."
        }
    }
}

tasks.register("verifyCountryAsset") {
    dependsOn("assembleDebug")
    val source = layout.projectDirectory.file("src/main/assets/countries.bin")
    val apkProvider = layout.buildDirectory.file("outputs/apk/debug/app-debug.apk")
    doLast {
        val sourceBytes = source.asFile.readBytes()
        ZipFile(apkProvider.get().asFile).use { apk ->
            val entry = checkNotNull(apk.getEntry("assets/countries.bin"))
            apk.getInputStream(entry).use { check(it.readBytes().contentEquals(sourceBytes)) }
        }
    }
}

dependencies {
    androidTestImplementation(platform("androidx.compose:compose-bom:2026.12.00"))
    androidTestImplementation("androidx.compose.ui:ui-test-junit4")
    androidTestImplementation("androidx.test.ext:junit:1.3.0")
    androidTestImplementation("androidx.test:runner:1.7.0")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.11.1")
    implementation(platform("androidx.compose:compose-bom:2026.12.00"))
    implementation("androidx.activity:activity-compose:1.13.0")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-core")
    implementation("com.squareup.okhttp3:okhttp:5.5.1")
    testImplementation("junit:junit:4.13.2")
    // Real org.json for JVM unit tests (Android's copy is a stub there): manifest parsing is tested.
    testImplementation("org.json:json:20240303")
}
