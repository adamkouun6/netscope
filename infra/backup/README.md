# Резервна копія сервера на комп'ютері

Щодня о 13:00 (або щойно комп'ютер увімкнеться) завдання Windows «NetScope backup» забирає дані із сервера через SSH, шифрує їх (AES-256-GCM) і одразу перевіряє файл.

**У копії:** `.env`, база Umami, дані Redis (скарги, рейтинг швидкості), ключ підпису списків блокування, аналітика, сертифікати. Код лежить у Git, а GeoIP, списки й дані intel завантажуються знову.

| Де | Що |
|---|---|
| `%USERPROFILE%\NetScope-backup\copies` | 30 останніх копій і по одній на місяць за рік |
| `%USERPROFILE%\NetScope-backup\backup.log` | журнал |
| `%USERPROFILE%\NetScope-keys\backup-password.txt` | пароль копій |

**Збережіть пароль ще й у менеджері паролів.** Без нього копії не відкрити.

Якщо запуск невдалий і свіжої копії немає понад 3 дні, з'явиться вікно Windows.

```
node infra/backup/backup.mjs install                    # створити або оновити завдання
node infra/backup/backup.mjs run                        # копія зараз
node infra/backup/backup.mjs verify                     # перевірити останню
node infra/backup/backup.mjs restore <файл> <тека>      # розшифрувати в порожню теку
```

## Відновлення на новому сервері

1. Розшифруйте копію командою `restore`.
2. Покладіть `env` у `/opt/netscope/.env` (`chmod 600`) і запустіть звичайний деплой.
3. База Umami: `docker compose -p netscope --profile stats up -d --wait umami-db`, потім `docker exec -i netscope-umami-db-1 pg_restore -U umami -d umami --clean --if-exists < umami.dump` і `... --profile stats up -d umami`.
4. Redis: зупиніть `cache`, покладіть `dump.rdb` у том `netscope_state-data` (власник `redis`), запустіть `cache`.
5. `blocklist.pem` поверніть у том `netscope_blocklist-key`. Без цього ключа встановлені застосунки не приймуть нові списки.
6. Видаліть розшифровану теку.
