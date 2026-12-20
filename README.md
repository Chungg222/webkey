# WebKey

Web quản lý & xác thực key (Plus/Pro) chạy bằng Node.js + Express, lưu dữ liệu cục bộ tại `data/keys.json`.

## Tính năng

- Tạo key (Plus / Pro)
- Chọn thời hạn: số ngày tuỳ chọn hoặc **vĩnh viễn**
- Gia hạn key (cộng dồn ngày) hoặc chuyển sang vĩnh viễn
- Giới hạn số thiết bị (`maxDevices`) cho mỗi key
- Thu hồi / mở lại key
- Reset thiết bị đã kích hoạt
- Xóa key
- API xác thực cho app/client: `POST /api/verify`
- Bảo vệ trang quản trị bằng `ADMIN_KEY` (khuyên dùng khi deploy public)

## Chạy local (Windows)

```powershell
npm install
npm start
```

Mở: http://localhost:3000

## Biến môi trường

| Biến | Mặc định | Mô tả |
|---|---|---|
| `PORT` | `3000` | Cổng server lắng nghe |
| `HOST` | `0.0.0.0` | Địa chỉ bind |
| `ADMIN_KEY` | *(trống)* | Nếu đặt, các API quản lý (`/api/keys*`, `/api/stats`) sẽ yêu cầu header `x-admin-key`. API `/api/verify` vẫn public để app gọi |
| `DATA_DIR` | `./data` | Thư mục chứa `keys.json` |

Ví dụ (PowerShell):

```powershell
$env:ADMIN_KEY="mat-khau-admin-manh"
$env:PORT="3000"
npm start
```

> Khi bật `ADMIN_KEY`, mở web và bấm nút **"Khóa admin"** (góc phải trên) để nhập key. Key được lưu trong trình duyệt (localStorage) của bạn.

## API

### Xác thực key (cho app/client)
`POST /api/verify`

```json
{
  "key": "PLUS-XXXX-XXXX-XXXX",
  "deviceId": "DEVICE-001",
  "deviceName": "PC Văn phòng"
}
```

Phản hồi hợp lệ sẽ trả về `valid: true`, gói (`plus/pro`), hạn dùng, số thiết bị. Nếu vượt giới hạn thiết bị sẽ trả lỗi.

### Quản lý (cần `x-admin-key` nếu bật `ADMIN_KEY`)
- `GET /api/config` — cấu hình public (có bật admin hay không)
- `GET /api/health` — health check
- `GET /api/stats` — thống kê
- `GET /api/keys` — danh sách key
- `POST /api/keys` — tạo key
- `PUT /api/keys/:id` — cập nhật key
- `POST /api/keys/:id/extend` — gia hạn (`{ "days": 30 }` hoặc `{ "permanent": true }`)
- `POST /api/keys/:id/reset-devices` — reset thiết bị
- `DELETE /api/keys/:id` — xóa key

## Deploy lên subdomain Yunamo (ví dụ: `key.loc.cc`)

Yunamo dùng để **cấp subdomain + quản lý DNS**. Web này vẫn cần chạy trên một máy chủ/VPS có IP public (hoặc nền tảng Node hosting). Cách làm chuẩn:

### 1) Chuẩn bị VPS
- Một VPS Ubuntu (hoặc Linux tương đương) có IP public, ví dụ `203.0.113.10`.
- Mở port `80` và `443` (và `22` cho SSH).

### 2) Đăng ký subdomain trên Yunamo
1. Đăng nhập https://yunamo.com
2. Đăng ký subdomain, ví dụ `key.loc.cc` (hoặc tên miền bạn chọn trên Yunamo).
3. Vào phần quản lý DNS của subdomain đó và tạo record:
   - **Type:** `A`
   - **Name/Host:** `@` (root của subdomain, ví dụ `key.loc.cc`)
   - **Value:** IP VPS của bạn (ví dụ `203.0.113.10`)
   - **TTL:** mặc định
4. (Tuỳ chọn) thêm bản ghi `www` nếu muốn:
   - Type `CNAME`, Host `www`, Value `key.loc.cc`
5. Chờ DNS cập nhật (thường vài phút). Kiểm tra:
   ```bash
   ping key.loc.cc
   ```

> Lưu ý Yunamo: bản ghi gốc của subdomain nên trỏ A record tới IP để hoạt động/health check ổn định.

### 3) Cài Node.js trên VPS
```bash
sudo apt update
sudo apt install -y curl ca-certificates nginx
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs
node -v
npm -v
```

### 4) Upload code và chạy app
```bash
sudo mkdir -p /var/www/webkey
# upload toàn bộ code vào /var/www/webkey (scp/git/sftp)
cd /var/www/webkey
npm install --omit=dev

# chạy thử
ADMIN_KEY="dat-mat-khau-manh" PORT=3000 HOST=127.0.0.1 node server.js
```

Kiểm tra local trên VPS:
```bash
curl http://127.0.0.1:3000/api/health
```

### 5) Chạy nền bằng PM2 (khuyên dùng)
```bash
sudo npm install -g pm2
cd /var/www/webkey
ADMIN_KEY="dat-mat-khau-manh" PORT=3000 HOST=127.0.0.1 pm2 start server.js --name webkey
pm2 save
pm2 startup
```

### 6) Cấu hình Nginx reverse proxy cho subdomain
Tạo file `/etc/nginx/sites-available/webkey`:

```nginx
server {
    listen 80;
    server_name key.loc.cc;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Bật site:
```bash
sudo ln -s /etc/nginx/sites-available/webkey /etc/nginx/sites-enabled/webkey
sudo nginx -t
sudo systemctl reload nginx
```

Lúc này truy cập: `http://key.loc.cc`

### 7) Bật HTTPS (Let's Encrypt)
```bash
sudo apt install -y certbot python3-certbot-nginx
sudo certbot --nginx -d key.loc.cc
```

Sau khi xong, truy cập: `https://key.loc.cc`

## Ghi chú bảo mật khi public

- **Bật `ADMIN_KEY`** trước khi public (nếu không ai có link cũng có thể tạo/xóa key).
- Sao lưu file `data/keys.json`.
- Nếu cần nhiều admin / audit log / rate limit / chống brute-force, nên nâng cấp thêm (DB + auth + logging).

## Cấu trúc

```text
webkey/
  server.js          # API + static server
  public/
    index.html       # Giao diện
    styles.css       # CSS
    app.js           # Logic frontend
  data/
    keys.json        # Dữ liệu key (tự tạo khi chạy)
```
