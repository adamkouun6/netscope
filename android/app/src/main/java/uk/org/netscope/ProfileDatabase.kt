package uk.org.netscope

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import androidx.core.database.sqlite.transaction

// Profile retention is independent of the opt-in connection journal.
internal class ProfileDatabase(context: Context) :
    SQLiteOpenHelper(context.applicationContext, "behavior_profiles.db", null, 1) {
    override fun onConfigure(db: SQLiteDatabase) {
        super.onConfigure(db)
        db.enableWriteAheadLogging()
    }

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL("CREATE TABLE profiles (name TEXT PRIMARY KEY, samples TEXT NOT NULL)")
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) = Unit

    fun read(): Map<String, String> = buildMap {
        readableDatabase.rawQuery("SELECT name, samples FROM profiles", null).use { cursor ->
            while (cursor.moveToNext()) put(cursor.getString(0), cursor.getString(1))
        }
    }

    fun update(previous: Map<ProfileKey, Profile>, next: Map<ProfileKey, Profile>, clear: Boolean) {
        if (!clear && previous === next) return
        fun name(k: ProfileKey) = "${k.pkg}|${k.installed}|${k.link}"
        writableDatabase.transaction {
            if (clear) delete("profiles", null, null)
            else for (key in previous.keys) if (key !in next)
                delete("profiles", "name=?", arrayOf(name(key)))
            compileStatement("INSERT OR REPLACE INTO profiles(name, samples) VALUES (?, ?)").use { stmt ->
                for ((key, profile) in next) {
                    if (!clear && previous[key] === profile) continue
                    val value = profile.samples.joinToString(";") {
                        "${it.time},${it.sent},${it.received},${it.flows},${it.idleSent}"
                    } + if (profile.compound.isEmpty()) "" else profile.compound.joinToString(",", "#") { it.name }
                    stmt.bindString(1, name(key))
                    stmt.bindString(2, value)
                    stmt.executeInsert()
                }
            }
        }
    }
}
