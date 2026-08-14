# Deploying to abarjigay.com

> **Read this first — hosting requirements.**
> This app runs a **headless Chromium** (the WhatsApp engine) plus a **long-lived Node.js
> process**. It **will not run on shared cPanel/PHP hosting.** You need a **VPS or dedicated
> server** with **root/SSH access** (DigitalOcean, Hetzner, Contabo, Linode, AWS EC2, etc.).
> Point the `abarjigay.com` DNS `A` record at that server's IP.

The steps below assume **Ubuntu 22.04+**. A server with **2 GB RAM** is a sensible minimum
(Chromium is memory-hungry).

---

## 1. Install prerequisites

```bash
# Node.js 20 LTS
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt-get install -y nodejs

# MySQL
sudo apt-get install -y mysql-server

# Chromium's shared libraries (Puppeteer needs these even for its bundled Chrome)
sudo apt-get install -y \
  ca-certificates fonts-liberation libasound2 libatk-bridge2.0-0 libatk1.0-0 \
  libcups2 libdbus-1-3 libdrm2 libgbm1 libgtk-3-0 libnspr4 libnss3 \
  libx11-xcb1 libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libxkbcommon0 \
  xdg-utils wget

# Nginx + PM2
sudo apt-get install -y nginx
sudo npm install -g pm2
```

## 2. Create the MySQL database and user

```bash
sudo mysql
```
```sql
CREATE DATABASE whatsappmsg CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'whatsappmsg'@'localhost' IDENTIFIED BY 'a-strong-password';
GRANT ALL PRIVILEGES ON whatsappmsg.* TO 'whatsappmsg'@'localhost';
FLUSH PRIVILEGES;
EXIT;
```
(The app also auto-creates the database and tables on first run if the user has permission.)

## 3. Get the code onto the server

```bash
sudo mkdir -p /var/www/whatsappmsg && sudo chown $USER /var/www/whatsappmsg
# copy your project here (git clone, scp, rsync, etc.), then:
cd /var/www/whatsappmsg
npm install --omit=dev
```

## 4. Configure `.env`

```bash
cp .env.example .env
nano .env
```
Set at least:
```
PORT=3000
TRUST_PROXY=true
DB_HOST=localhost
DB_USER=whatsappmsg
DB_PASSWORD=a-strong-password
DB_NAME=whatsappmsg
WA_CC=880
# Admin login — CHANGE THESE:
ADMIN_USER=youradmin
ADMIN_PASSWORD=a-strong-login-password
SESSION_SECRET=<paste output of: openssl rand -hex 32>
```

> The app now requires a login. Set `ADMIN_USER` / `ADMIN_PASSWORD` to your own values and
> `SESSION_SECRET` to a long random string, otherwise it falls back to `admin` / `admin`.

## 5. Start with PM2

```bash
pm2 start ecosystem.config.js
pm2 save
pm2 startup        # run the command it prints, to start on boot
pm2 logs whatsappmsg   # watch the logs
```

## 6. Nginx reverse proxy + HTTPS

```bash
sudo cp deploy/nginx.conf.example /etc/nginx/sites-available/abarjigay.com
sudo ln -s /etc/nginx/sites-available/abarjigay.com /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx

# Free HTTPS certificate (after DNS points to this server):
sudo apt-get install -y certbot python3-certbot-nginx
sudo certbot --nginx -d abarjigay.com -d www.abarjigay.com
```

Now open **https://abarjigay.com**, click **Connect**, and scan the QR with
**WhatsApp Business → Linked Devices**.

---

## Operating notes

- **Keep `instances: 1`.** The WhatsApp session is one browser; you cannot cluster it.
- **The login session** lives on disk in `data/wwebjs_auth` (not MySQL — that's how
  whatsapp-web.js works). Back up the `data/` folder to avoid re-scanning the QR.
- **Uploaded photos** live in `uploads/`. Both `data/` and `uploads/` must be writable and
  persistent.
- **Updating:** `git pull && npm install --omit=dev && pm2 restart whatsappmsg`.
- **Security:** the app has an admin login (username + password from `.env`). Make sure you set a
  strong `ADMIN_PASSWORD` and a random `SESSION_SECRET`. Sessions are stored in MySQL and cookies
  are marked `secure` when `TRUST_PROXY=true` (i.e. over HTTPS).
- **Bans:** bulk/unsolicited messaging violates WhatsApp's ToS and can permanently ban your
  number. Keep the rate low, message opted-in contacts, and vary your text.
```
