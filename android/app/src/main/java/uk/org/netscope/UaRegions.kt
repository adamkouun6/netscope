package uk.org.netscope

/** City -> (ISO region code, Latin aliases). Mirrors src/lib/compare.ts on the website. */
internal val uaCityRegions: Map<String, Pair<String, List<String>>> = mapOf(
    "Вінниця" to ("UA-05" to listOf("vinnytsia", "vinnitsa")),
    "Дніпро" to ("UA-12" to listOf("dnipro", "dnepr", "dnepropetrovsk", "dnipropetrovsk")),
    "Донецьк" to ("UA-14" to listOf("donetsk")),
    "Житомир" to ("UA-18" to listOf("zhytomyr", "zhitomir")),
    "Запоріжжя" to ("UA-23" to listOf("zaporizhzhia", "zaporozhye")),
    "Івано-Франківськ" to ("UA-26" to listOf("ivano-frankivsk")),
    "Київ" to ("UA-30" to listOf("kyiv", "kiev")),
    "Кривий Ріг" to ("UA-12" to listOf("kryvyi-rih", "krivoy-rog")),
    "Кропивницький" to ("UA-35" to listOf("kropyvnytskyi")),
    "Луганськ" to ("UA-09" to listOf("luhansk", "lugansk")),
    "Луцьк" to ("UA-07" to listOf("lutsk")),
    "Львів" to ("UA-46" to listOf("lviv", "lvov")),
    "Маріуполь" to ("UA-14" to listOf("mariupol")),
    "Миколаїв" to ("UA-48" to listOf("mykolaiv", "nikolaev")),
    "Одеса" to ("UA-51" to listOf("odesa", "odessa")),
    "Полтава" to ("UA-53" to listOf("poltava")),
    "Рівне" to ("UA-56" to listOf("rivne")),
    "Севастополь" to ("UA-40" to listOf("sevastopol")),
    "Сімферополь" to ("UA-43" to listOf("simferopol")),
    "Суми" to ("UA-59" to listOf("sumy")),
    "Тернопіль" to ("UA-61" to listOf("ternopil")),
    "Ужгород" to ("UA-21" to listOf("uzhhorod", "uzhgorod")),
    "Харків" to ("UA-63" to listOf("kharkiv", "kharkov")),
    "Херсон" to ("UA-65" to listOf("kherson")),
    "Хмельницький" to ("UA-68" to listOf("khmelnytskyi")),
    "Черкаси" to ("UA-71" to listOf("cherkasy")),
    "Чернівці" to ("UA-77" to listOf("chernivtsi")),
    "Чернігів" to ("UA-74" to listOf("chernihiv"))
)

/** Finds the Ukrainian city (as named in speed.json) for an IP identity, or null. */
internal fun detectUaCity(identity: IpIdentity?): String? {
    if (identity?.countryCode != "UA") return null
    val key = identity.city?.lowercase()?.replace(' ', '-') ?: return null
    return uaCityRegions.entries.firstOrNull { (city, v) ->
        city.lowercase().replace(' ', '-') == key || key in v.second
    }?.key
}
