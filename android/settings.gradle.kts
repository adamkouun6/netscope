pluginManagement { repositories { google(); mavenCentral(); gradlePluginPortal() } }
dependencyResolutionManagement { repositories { google(); mavenCentral() } }
rootProject.name = "NetScope"
include(":app")
if (providers.gradleProperty("testClients").isPresent) include(":testclients")
