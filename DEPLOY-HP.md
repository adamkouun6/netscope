# NetScope на домашньому HP з 8 ГБ RAM і SSD 256 ГБ

Ціль першого запуску — відкрити сайт на своєму ПК через приватне з’єднання, перевірити його і лише потім підключити домен. Для одного проєкту обрав би Debian 13 amd64 без графічного інтерфейсу і Docker Compose. Proxmox VE зручний, якщо хочеш керувати віртуальними машинами, робити знімки перед оновленнями або згодом додати інші сервери.

## 1. Підготуй HP

Для обох названих моделей я б обрав варіант А навіть із другим легким тестовим проєктом. За даними Intel, [Celeron N4000](https://www.intel.com/content/www/us/en/products/sku/128988/intel-celeron-processor-n4000-4m-cache-up-to-2-60-ghz/specifications.html) має 2 ядра, [N4100](https://www.intel.com/content/www/us/en/products/sku/128983/intel-celeron-processor-n4100-4m-cache-up-to-2-40-ghz/specifications.html) має 4 ядра. Обидва підтримують VT-x, для обох офіційний максимум пам’яті становить 8 ГБ. Плануй сервер із наявною пам’яттю. Щоб розрізнити моделі, виконай на самому HP у Windows PowerShell

```powershell
Get-CimInstance Win32_ComputerSystem | Select-Object Model, SystemSKUNumber
Get-CimInstance Win32_Processor | Select-Object Name, NumberOfCores, NumberOfLogicalProcessors, VirtualizationFirmwareEnabled
Get-PhysicalDisk | Select-Object FriendlyName, HealthStatus, Size
```

Зроби копію всіх важливих файлів з SSD і флешки на інший пристрій. Перевір, що вони відкриваються. **Запис образу зітре флешку. Вибір усього SSD під нову систему зітре Windows і дані на ньому.** Від’єднай диск із копією перед інсталяцією.

Підключи блок живлення та Ethernet від роутера. Якщо роз’єму немає, підійде сумісний з Linux USB–Ethernet. Залиш вентиляційні отвори вільними. Зарезервуй IP сервера в DHCP роутера. За можливості розмісти сервер в окремій мережі з обмеженим доступом до домашніх пристроїв. Поки не створюй правил переадресації портів.

## 2. Вибери один шлях

### А. Debian безпосередньо на HP

1. Завантаж [Debian stable amd64 netinst](https://www.debian.org/download.en.html), звір SHA512 з опублікованим значенням через `Get-FileHash -Algorithm SHA512 шлях_до_ISO`. Запиши образ на флешку від 4 ГБ через [Rufus](https://rufus.ie/).
2. Увімкни HP, натискай Esc і вибери Boot Device Options, зазвичай F9. Завантаж флешку UEFI. Клавіші можуть залежати від моделі.
3. Вибери Install, ім’я машини `netscope`, часовий пояс Europe/Kyiv. Залиш пароль root порожнім, щоб перший звичайний користувач отримав sudo. У прикладах це `ops`. Встанови довгий унікальний пароль.
4. Тільки якщо SSD можна стерти, вибери автоматичне розбиття всього потрібного SSD, усі файли в одному розділі, ext4. Перевір перелік змін перед записом.
5. На екрані вибору програм залиш SSH server і standard system utilities. Зніми Debian desktop environment та графічні оболонки. Заверши інсталяцію, витягни USB і перезавантаж.

### Б. Proxmox VE на HP, Debian усередині VM

[Proxmox рекомендує](https://www.proxmox.com/en/products/proxmox-virtual-environment/requirements) щонайменше 2 ГБ під саму систему і додаткову пам’ять для гостей. Для однієї VM я б почав із 4 ГіБ, а після вимірювань спробував 5 ГіБ. Залиш запас для хоста та інтегрованої графіки.

1. У BIOS HP (зазвичай F10) увімкни [Virtualization Technology](https://support.hp.com/gb-en/document/ish_5637142-5637191-16), якщо вимкнено. Потрібні x86-64 та VT-x або AMD-V для KVM.
2. Завантаж [Proxmox VE ISO](https://www.proxmox.com/en/downloads/proxmox-virtual-environment/iso), звір SHA256. У Rufus обери **DD mode**. Завантаж флешку з меню HP, вибери Install Proxmox VE. Перевір вибраний SSD. Для одного SSD з 8 ГБ обрав би стандартний ext4 з LVM-thin. ZFS та Ceph тут не потрібні.
3. Вкажи надійний пароль адміністратора, робочу пошту, Ethernet, повне ім’я на зразок `pve.home.arpa`, вільну статичну адресу поза динамічним пулом, шлюз та DNS своєї мережі. Запиши показану адресу. Після перезавантаження відкрий з ПК `https://IP_Proxmox:8006` у приватній мережі. Перевір сертифікат хоста. Перший вхід — root, Linux PAM.
4. У вузлі відкрий Updates → Repositories. З підпискою використовуй Enterprise. Для домашнього тесту без підписки вимкни недоступні Enterprise-репозиторії та додай pve-no-subscription. Він проходить менше перевірок. Онови вузол. Див. [посібник Proxmox](https://pve.proxmox.com/pve-docs/pve-admin-guide.pdf).
5. Завантаж Debian netinst ISO в local → ISO Images. У Create VM вибери 1 socket, 2 cores за наявності двох ядер, CPU host, RAM 4096 MiB, диск 64 GiB на local-lvm, VirtIO SCSI, мережа VirtIO через vmbr0. Увімкни Start at boot. Не віддавай VM весь SSD.
6. У консолі VM встанови Debian за кроками 3–5 варіанта А на віртуальний диск. Закріпи **окрему IP-адресу VM**. Усі подальші команди для Docker і Codex виконуй у Debian VM. Панель Proxmox залиш приватною. Для резервних копій VM вибери зовнішнє сховище.

## 3. Живлення та доступ

На фізичному Linux-хості, тобто на Debian у варіанті А або на самому Proxmox у варіанті Б, можна вимкнути сон через закриття кришки. Якщо кришка буде відкрита, цей крок необов’язковий. У консолі root на Proxmox пропусти `sudo`.

```bash
sudo install -d /etc/systemd/logind.conf.d
printf '%s\n' '[Login]' 'HandleLidSwitch=ignore' 'HandleLidSwitchExternalPower=ignore' 'HandleLidSwitchDocked=ignore' | sudo tee /etc/systemd/logind.conf.d/80-netscope.conf
```

Після планового перезавантаження перевір доступ із закритою кришкою і температури. Перевір автозапуск після повернення живлення, якщо BIOS це підтримує. Для роботи під час відключень потрібне живлення також для роутера й оптичного термінала. [Параметри systemd-logind](https://manpages.debian.org/trixie/systemd/logind.conf.5.en.html).

У Debian під `ops` виконай

```bash
sudo apt update
sudo apt upgrade
sudo apt install ca-certificates curl openssl git openssh-server
sudo systemctl enable --now ssh
hostname -I
ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub
```

Удома використовуй приватну адресу Debian. Для доступу ззовні встанови [Tailscale на Debian](https://tailscale.com/docs/install/linux) та [на Windows](https://tailscale.com/download/windows), підключи обидва до однієї приватної мережі, обмеж доступ своїми пристроями. На сервері виконай `sudo tailscale up`, потім `tailscale ip -4`. Використовуй звичайний OpenSSH через цю адресу. Не переадресовуй 22 або 8006 на роутері. Перевір також вхідні правила IPv6.

У Windows PowerShell заміни приклад IP на адресу Debian. Перевір відбиток ключа при першому підключенні. Якщо файл ключа вже є, не перезаписуй його. Новий ключ захисти парольною фразою.

```powershell
$ServerIP = "192.168.1.50"
New-Item -ItemType Directory -Force "$HOME\.ssh" | Out-Null
ssh-keygen -t ed25519 -f "$HOME\.ssh\netscope_ops"
Get-Content "$HOME\.ssh\netscope_ops.pub" | ssh "ops@$ServerIP" 'umask 077 && mkdir -p ~/.ssh && tr -d "\r" >> ~/.ssh/authorized_keys'
ssh -i "$HOME\.ssh\netscope_ops" "ops@$ServerIP"
```

Після успішного входу додай цей блок у файл `%USERPROFILE%\.ssh\config` на Windows, підставивши свою адресу. Збережи інші записи.

```sshconfig
Host netscope-ops
    HostName 192.168.1.50
    User ops
    IdentityFile ~/.ssh/netscope_ops
    IdentitiesOnly yes
```

Тримай поточну сесію відкритою. Перевір у другій вкладці `ssh netscope-ops`. Коли ключ працює, можна вимкнути вхід за паролем і root у Debian. Зроби це після встановлення ключів для всіх потрібних акаунтів, включно з розділом 7, якщо його використовуєш.

```bash
printf '%s\n' 'PermitRootLogin no' 'PasswordAuthentication no' 'KbdInteractiveAuthentication no' | sudo tee /etc/ssh/sshd_config.d/00-netscope.conf
sudo /usr/sbin/sshd -t && sudo systemctl reload ssh
```

Знову перевір вхід у новій вкладці, перш ніж закрити попередню.

## 4. Docker і перше перенесення

На чистому Debian під `ops` встанови [Docker Engine і Compose plugin](https://docs.docker.com/engine/install/debian/).

```bash
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
sudo tee /etc/apt/sources.list.d/docker.sources >/dev/null <<EOF
Types: deb
URIs: https://download.docker.com/linux/debian
Suites: $(. /etc/os-release && echo "$VERSION_CODENAME")
Components: stable
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/docker.asc
EOF
sudo apt update
sudo apt install docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo systemctl enable --now docker
sudo docker compose version
mkdir -m 700 ~/netscope
mkdir ~/netscope/data
```

З Windows PowerShell передай підготовлений знімок коду й дві локальні бази. Заміни шлях, якщо перемістив архів.

```powershell
Set-Location D:\ez
scp .\test-results\netscope-hp.tar.gz netscope-ops:netscope/
scp .\data\dbip-city-lite.mmdb .\data\dbip-asn-lite.mmdb netscope-ops:netscope/data/
```

У Debian для **першого** розгортання в новій теці виконай

```bash
cd ~/netscope
tar -xzf netscope-hp.tar.gz
mv netscope-hp.tar.gz ../
chmod 644 data/*.mmdb
umask 077
test ! -e .env && sed -e "s/^PROBE_SERVICE_TOKEN=.*/PROBE_SERVICE_TOKEN=$(openssl rand -hex 32)/" \
  -e "s/^SPEED_SECRET=.*/SPEED_SECRET=$(openssl rand -hex 32)/" \
  -e 's/^HTTP_PORT=.*/HTTP_PORT=127.0.0.1:8080/' \
  -e 's/^HTTPS_PORT=.*/HTTPS_PORT=127.0.0.1:8443/' .env.example > .env
sudo docker compose config --quiet
sudo docker compose --parallel 1 build web probe
sudo docker compose up -d --wait gateway web cache responses probe
sudo docker compose ps
curl -fsS http://127.0.0.1:8080/readyz
curl -fsS http://127.0.0.1:8080/api/features
curl -fsS http://127.0.0.1:8080/analytics/status.json
```

У цьому проєкті значення HTTP_PORT та HTTPS_PORT підставляються перед портом контейнера. Префікс 127.0.0.1 обмежує публікацію локальним інтерфейсом. [Docker може обійти правила UFW для опублікованих портів](https://docs.docker.com/engine/install/debian/). У `docker compose ps` перевір прив’язку gateway до 127.0.0.1. Не показуй повний вивід `docker compose config` стороннім, він може містити секрети.

На Windows запусти `ssh -N -L 8080:127.0.0.1:8080 netscope-ops` і залиш термінал відкритим. Відкрий **http://localhost:8080**. Це збігається з PUBLIC_ORIGIN у шаблоні. Перевір головну, аналітику, /privacy та /terms. Очікуй `mode=public`, `admin=false`, `lab=false`. У цьому тунелі IP відвідувача буде локальним. Реальну адресу перевір після публікації.

## 5. Як заощадити пам’ять

Перший запуск вище використовує готові JSON із public/analytics. На чистому томі вони копіюються з образу. Фоновий сервіс analytics поки вимкнений, тому немає автоматичних оновлень і щоденних копій. Повторний запуск `up -d` без переліку сервісів увімкне і його. Уже запущений worker зупиняй окремо через `sudo docker compose stop analytics`.

Для перевірки навантаження виконай `free -h`, `df -h /`, `sudo docker stats --no-stream`. Залиш 20–30 ГБ вільними. За наявності запасу можна спробувати `sudo docker compose up -d --build analytics` і перевірити `sudo docker compose logs --tail=50 analytics`. Реальний пік виникне, коли буде новий квартал Ookla. Worker завантажує два Parquet, а Python викликає fetchnumpy() до розбиття на порції. Успішний запуск без нових файлів не вимірює цей пік. На слабкому CPU я б робив квартальний перерахунок на потужнішому ПК та окремо оновлював том analytics-data.

### Паралельний тест іншого проєкту

Спочатку перевір NetScope окремо. Збірки образів Linux/amd64 та важкі перерахунки бажано виконувати на потужнішому комп’ютері або в CI. Якщо збираєш на HP, роби це послідовно в години низького навантаження. Обмеження запущених контейнерів не обмежують процес збирання.

Для власного легкого проєкту створи окрему теку `~/sandbox-app` з власними compose.yaml, .env і томами. Дай йому [окрему назву Compose](https://docs.docker.com/compose/how-tos/project-name/). У його compose.yaml адаптуй відповідний сервіс за прикладом нижче. Збережи його власні image або build. Заміни 3000 на внутрішній порт програми й прибери решту публікацій цього порту. Не підключай мережі, секрети та томи NetScope.

```yaml
services:
  app:
    restart: "no"
    ports:
      - "127.0.0.1:18080:3000"
    deploy:
      resources:
        limits:
          cpus: "0.50"
          memory: 768M
```

Це початкові [ліміти одного контейнера](https://docs.docker.com/reference/compose-file/deploy/#resources) для легкого застосунку. Для N4100 за наявності запасу спробуй 1 CPU. Додаткові сервіси, наприклад базу даних, враховуй окремо. Якщо другий проєкт потребує важкого парсингу або браузерної автоматизації, тестуй його на основному ПК.

У теці другого проєкту виконай `sudo docker compose -p sandbox-app config --quiet`, потім `sudo docker compose -p sandbox-app up -d`. На Windows відкрий тунель `ssh -N -L 18080:127.0.0.1:18080 netscope-ops` і перейди на http://localhost:18080. Перевір `sudo docker stats --no-stream`, `free -h` та чуйність NetScope під час тесту. Якщо з’являються затримки або система активно використовує swap, зупини другий проєкт у його теці командою `sudo docker compose -p sandbox-app stop`.

## 6. Домен і публічний доступ

На наданому кабельному тесті отримано 465,61 Мбіт/с на завантаження, 445,33 Мбіт/с на віддачу та 10 мс затримки до тестового вузла. Цього достатньо для пілотного сайту із зовнішніми вузлами спідтесту. Якщо вимірював на іншому пристрої, повтори перевірку на HP. У Windows командою `Get-NetAdapter | Select-Object Name, Status, LinkSpeed` перевір, чи Ethernet узгодив 1 Гбіт/с. Швидкість з’єднання сама по собі не підтверджує доступність сервера з інтернету.

Запитай провайдера про доступну ззовні IPv4, CGNAT, вхідні TCP 80/443 та умови хостингу. Публічна динамічна IP теж підходить з автоматичним оновленням DNS. Для початку залиш DIAGNOSTIC_HOSTS порожнім. Це обмежить активні перевірки. Перевір контакт OPERATOR_EMAIL, сторінки конфіденційності, дозволи на сторонні вузли спідтесту та [умови Ookla Open Data](https://github.com/teamookla/ookla-open-data) перед монетизацією.

**Варіант 1. Прямий доступ.** Створи DNS A для свого домену на публічну IPv4, без CDN-проксі. AAAA додавай лише після перевірки IPv6. На Debian у `~/netscope/.env` зміни тільки наведені поля, збережи обидва секрети. Заміни приклади домену і пошти.

```dotenv
SITE_ADDRESS=net.example.org
PUBLIC_ORIGIN=https://net.example.org
HTTP_PORT=80
HTTPS_PORT=443
OPERATOR_EMAIL=admin@example.org
```

Спрямуй з роутера лише TCP 80 і 443 на Debian або його VM. Не використовуй DMZ. Перевір вхідні правила для IPv6 окремо. У `~/netscope` повтори `sudo docker compose config --quiet`, потім `sudo docker compose up -d --wait gateway web cache responses probe`. [Caddy налаштовує HTTPS автоматично](https://caddyserver.com/docs/automatic-https). У разі помилки перевір `sudo docker compose logs --tail=60 gateway web`. Домашню IP-адресу буде видно через DNS. Публічний трафік використовуватиме твій канал.

**Варіант 2. Cloudflare Tunnel для netscope.org.uk.** Збережи прив’язки 127.0.0.1 і SITE_ADDRESS=:80 з кроку 4. Не відкривай портів роутера. Файл compose.tunnel.yaml встановлює PUBLIC_ORIGIN=https://netscope.org.uk. Після активації використовуй публічний домен для дій із POST. Приватний перегляд на 8080 залишається для читання.

1. У [Cloudflare](https://developers.cloudflare.com/tunnel/get-started/) відкрий Networking → Tunnels і створи окремий тунель netscope. Для підготовленої VM запусти на Windows-ПК `D:\ez\test-results\connect-netscope-tunnel.cmd`. Встав одну команду встановлення у приховане поле SSH. Сценарій бере з неї лише токен. Він зберігається за межами проєкту в /etc/netscope/tunnel-token, UID 65532, права 0400, батьківський каталог 0700 root. Не передавай його в чат чи Git.
2. Коли тунель стане Healthy, додай Published application для netscope.org.uk. Залиш Subdomain і Path порожніми. Сервіс HTTP, URL `127.0.0.1:8081`. Збережи оригінальний заголовок Host і поштові MX та TXT. Не кешуй /api/* у правилах Cloudflare.
3. Порт 8081 існує тільки у спільному мережевому просторі конектора та tunnel-gateway. Цей Caddy приймає [CF-Connecting-IP](https://developers.cloudflare.com/support/troubleshooting/restoring-visitor-ips/restoring-original-visitor-ips/) від локального конектора. Не публікуй цей порт через Docker. Звичайний gateway на 8080 ігнорує заголовок.

У каталозі ~/netscope на VM використовуй обидва файли Compose.

```bash
dc() { sudo docker compose -f compose.yaml -f compose.tunnel.yaml "$@"; }
dc ps
# Припинити публічний доступ
dc stop cloudflared
# Відновити після перевірки конфігурації
dc up -d --wait gateway web cache responses probe tunnel-gateway cloudflared
```

**Перевірка ззовні.** Вимкни Wi-Fi на телефоні. Перевір HTTPS, /readyz, /api/features, сторінку визначення IP та звичайну дію, яка надсилає POST. Порівняй IP з незалежною перевіркою того самого протоколу окремо в мобільній і домашній мережах. /api/local-lab та /api/system-status у public мають повертати 404. Не відкривай назовні 22, 53, 3000, 3030, 3100, 6379, 8006 чи 9091. Якщо є проблема, спочатку вимкни переадресацію або маршрут тунелю.

## 7. Робота з Codex

Для початку можна редагувати й тестувати в D:\ez на Windows. Для прямої роботи на сервері використовуй [віддалений проєкт через SSH](https://learn.chatgpt.com/docs/remote-connections). Дай йому окремий обліковий запис із власною копією коду. У групи sudo і [docker](https://docs.docker.com/engine/install/linux-postinstall/) його не додавай. Адміністратор `ops` контролює бойову теку і випуск.

На Debian під `ops` після кроку 4 виконай

```bash
sudo adduser --disabled-password --gecos "" coder
sudo install -d -m 700 -o coder -g coder /home/coder/netscope
sudo -u coder tar -xzf - -C /home/coder/netscope < ~/netscope-hp.tar.gz
```

На Windows створи окремий ключ і передай тільки публічну частину через ops.

```powershell
ssh-keygen -t ed25519 -f "$HOME\.ssh\netscope_coder"
scp "$HOME\.ssh\netscope_coder.pub" netscope-ops:netscope_coder.pub
ssh -t netscope-ops 'sudo install -d -m 700 -o coder -g coder /home/coder/.ssh && sudo install -m 600 -o coder -g coder ~/netscope_coder.pub /home/coder/.ssh/authorized_keys'
```

Це команди для нового користувача. Якщо в нього вже є authorized_keys, додай ключ окремим рядком, не замінюй файл. Додай у конфіг SSH на Windows ще один запис зі своєю адресою.

```sshconfig
Host netscope-dev
    HostName 192.168.1.50
    User coder
    IdentityFile ~/.ssh/netscope_coder
    IdentitiesOnly yes
```

1. Перевір `ssh netscope-dev`. У середовищі coder встанови [Node.js 24](https://nodejs.org/en/download) з npm для роботи з проєктом, потім [Codex CLI](https://github.com/openai/codex) через `npm install -g @openai/codex` у користувацькому середовищі. Не використовуй sudo для входу в Codex.
2. Авторизуйся самостійно командою [codex login --device-auth](https://learn.chatgpt.com/docs/auth?surface=cli), якщо цей метод доступний в акаунті. З Windows перевір `ssh netscope-dev 'command -v codex && codex --version && node -v'`. CLI має бути в PATH для SSH. Не передавай у чат паролі, коди входу, .env або приватні ключі.
3. У десктопному застосунку відкрий Settings → Connections → SSH, додай netscope-dev та обери /home/coder/netscope. Відкрий чат у цьому проєкті. Для роботи в копії виконай `npm ci`, `npm run typecheck`, `npm test`, `npm run build`, `node tests/runtime-modes.mjs`. На 8 ГБ краще збирати на потужнішому ПК, особливо коли сайт вже працює.
4. Архів — одноразовий знімок без .git. Для регулярних релізів створи приватний репозиторій з однієї перевіреної копії, зафіксуй початкову версію й використовуй його для обох робочих копій. Випускай перевірений коміт через ops, після резервування. Не запускай від root довільний compose.yaml з робочої теки coder. За потреби автоматизуй випуск через окремий перевірений процес із правом встановлювати лише погоджені версії.

## 8. Що зберегти перед оновленням

* Скопіюй за межі HP поточний код, захищений .env, каталог data та том analytics-data. Збережи попередню версію для відкату. Якщо використовуєш Caddy з HTTPS, подбай про захищену копію caddy-data. Не публікуй її.
* Окремий worker пише до 14 щоденних копій у локальний том analytics-backups. Без нього автоматичних копій немає. Скрипт services/backup.mjs не охоплює asn.json. Копіюй весь том. Оновлення образу не замінює наявного тому. Не використовуй `docker compose down -v` при оновленні.
* Redis для стану і кешу працюють без запису на диск. При перезапуску Redis зникнуть зокрема тимчасові повідомлення про збої та внески до рейтингу. Якщо вони мають зберігатися, до запуску налаштуй стійке сховище для стану з урахуванням строків зберігання.
* Після пробного перезавантаження перевір `sudo docker compose ps`, домен, зовнішній IP, аналітику та доступ SSH. /readyz підтверджує лише здатність вебпроцесу приймати запити. Відновлення з копії перевір окремо.
