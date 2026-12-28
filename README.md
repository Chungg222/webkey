# WebKey

Web quản lý & xác thực key Plus, Pro và Siêu cấp VIP Pro chạy bằng Node.js + Express, lưu dữ liệu cục bộ tại `data/keys.json`. Giao diện tiếng Việt phong cách dark glass (tối giản, glass surface), có hiệu ứng reveal/tilt nhẹ và hỗ trợ `prefers-reduced-motion`.

## Tính năng

- Giao diện quản trị dark glass: hero, thẻ thống kê, bảng key, modal chỉnh sửa/gia hạn
- Tạo key Plus, Pro hoặc Siêu cấp VIP Pro, có thể nhập key tùy chỉnh
- Chọn thời hạn: 7/30/90/180/365 ngày, tùy chỉnh số ngày hoặc **vĩnh viễn**
- Gia hạn key (cộng dồn ngày) hoặc chuyển sang vĩnh viễn
- Giới hạn số thiết bị (`maxDevices`) cho mỗi key
- Thu hồi / mở lại key
- Reset thiết bị đã kích hoạt
- Xóa key
- Lọc theo hạng, trạng thái và tìm kiếm theo key/ghi chú
- API xác thực cho app/client: `POST /api/verify`
- Khi bật `ADMIN_KEY`: **bắt buộc nhập ADMIN_KEY** khi vào web (không có "Để sau"), khóa chỉ xác thực trong phiên và không lưu trên trình duyệt

## Chạy local (Windows)

```powershell
npm install
npm start
```

Mở: http://localhost:3000

Chế độ phát triển tự reload:

```powershell
npm run dev
```

## Biến môi trường

| Biến | Mặc định | Mô tả |
|---|---|---|
| `PORT` | `3000` | Cổng server lắng nghe |
| `HOST` | `0.0.0.0` | Địa chỉ bind |
| `ADMIN_KEY` | *(trống)* | Nếu đặt, các API quản lý (`/api/keys*`, `/api/stats`) yêu cầu header `x-admin-key`. API `/api/verify` vẫn public |
| `DATA_DIR` | `./data` | Thư mục chứa `keys.json` |
| `ALLOWED_ORIGINS` | *(trống)* | Danh sách origin CORS cho phép (phân tách dấu phẩy), dùng khi cần gọi admin API từ origin khác |

Ví dụ (PowerShell):

```powershell
$env:ADMIN_KEY="mat-khau-admin-manh"
$env:PORT="3000"
npm start
```

> Khi bật `ADMIN_KEY`, web sẽ hiện cửa sổ khóa và yêu cầu nhập đúng ADMIN_KEY trước khi dùng trang quản trị. Khóa admin chỉ gửi qua header `x-admin-key` (không gửi qua query string).

## API

### Trang nhận key công khai (`/getkey`)

Khách truy cập `/getkey` để chọn nền tảng đang bật (Azlink hoặc Link4m) và gói key. Bảng quản trị vẫn sử dụng `ADMIN_KEY`; trang nhận key không yêu cầu khóa quản trị.

| Gói | Số link | Thiết bị tối đa | Hạn từ khi cấp |
|---|---:|---:|---:|
| Plus | 1 | 1 | 1 ngày |
| Pro | 2 | 3 | 1 ngày |
| Siêu cấp VIP Pro (`sieucapvippro`) | 4 | 5 | 2 ngày |

Để bật trên Altare, đặt `ADMIN_KEY`, giữ nguyên Data folder `/data` và cấu hình các biến sau:

| Biến | Giá trị |
|---|---|
| `AZLINK_API_TOKEN` | Token trong mục **Quick Link** của tài khoản Azlink. Chỉ đặt trên máy chủ. |
| `LINK4M_API_TOKEN` | Token trong mục **Tool → Developers API** của Link4m. Chỉ đặt trên máy chủ. |
| `LINK4M_EXTRA_SHORT_ORIGINS` | Tùy chọn. Nếu Link4m trả về tên miền khác đã được xác nhận, thêm origin HTTPS của tên miền đó, ví dụ `https://short.example.com`. Phân cách bằng dấu phẩy nếu có nhiều origin. |
| `GETKEY_BASE_URL` | `https://cetustech-webkey.go.altare.global` (chỉ origin, không thêm `/getkey`) |
| `GETKEY_ALLOW_UNVERIFIED_REDIRECTS` | Mặc định `true`: cấp key dựa trên lượt quay về cùng phiên. Đặt `false` để tắt cấp key tự động. |

Chỉ nền tảng có token cấu hình mới xuất hiện. Máy chủ gọi `https://azlink.io/api` (`api`, `url`, `format=json`) hoặc `https://link4m.co/api-shorten/v2` (`api`, `url`), rồi đưa `shortenedUrl` của nền tảng đã chọn cho trình duyệt. WebKey tự mở từng link trong cùng tab. Nút mở mỗi link chỉ hiện tối đa **1 phút**; sau đó `/getkey` hiện lại phần chọn gói. Nếu đã mở link, người dùng vẫn tiếp tục được lượt cũ trong cùng trình duyệt dù đã bắt đầu lượt mới.

WebKey chấp nhận link Link4m từ `link4m.com`, `link4m.co`, `link4m.net` và các biến thể `www`. Nếu vẫn gặp lỗi tên miền, lấy tên miền thực tế từ trường `shortenedUrl` của Developers API. Sau khi xác nhận đó là tên miền Link4m dùng để rút gọn link, thêm origin vào `LINK4M_EXTRA_SHORT_ORIGINS` trên Altare rồi redeploy. Chỉ nhập origin HTTPS, không kèm đường dẫn, tham số hay token.

Thời hạn cho cả lượt nhận key, tính từ lúc chọn gói: **Plus 20 phút, Pro 40 phút, Siêu cấp VIP Pro 60 phút**. Quay về hoặc yêu cầu cấp key sau thời hạn này sẽ báo timeout. Sau bước cuối hợp lệ, trang hiện key để sao chép. Tiến độ đang thực hiện sẽ mất nếu app khởi động lại; hạn và dữ liệu của key đã cấp vẫn được lưu trong `keys.json`.

WebKey dựa trên mã quay về một lần gắn với phiên trình duyệt; API rút gọn không gửi xác nhận độc lập cho WebKey qua luồng này. WebKey giới hạn số yêu cầu theo IP và toàn tiến trình.

### API nhận link cho bot Telegram

Cả hai endpoint dùng HTTPS và header `Authorization: Bearer <GETKEY_BOT_TOKEN>`. Gọi từ VPS của bot; không cần cookie, `ADMIN_KEY` hay token Azlink.

#### `GET /api/getkey/bot` — danh mục nền tảng và gói

Không gửi body. Ví dụ phản hồi `200 OK`:

```json
{
  "ok": true,
  "enabled": true,
  "providerCount": 2,
  "providers": [{ "id": "azlink", "label": "Azlink" }, { "id": "link4m", "label": "Link4m" }],
  "planCount": 3,
  "plans": [
    { "id": "plus", "label": "Plus", "linksRequired": 1, "maxDevices": 1, "keyDurationDays": 1, "sessionDurationMinutes": 20 },
    { "id": "pro", "label": "Pro", "linksRequired": 2, "maxDevices": 3, "keyDurationDays": 1, "sessionDurationMinutes": 40 },
    { "id": "sieucapvippro", "label": "Siêu cấp VIP Pro", "linksRequired": 4, "maxDevices": 5, "keyDurationDays": 2, "sessionDurationMinutes": 60 }
  ]
}
```

Bot dùng `providers` và `plans` để dựng nút, hiển thị `label` và gửi `id` khi tạo link. Các gói trong danh mục áp dụng cho mọi nền tảng được liệt kê. Khi thêm nền tảng vào WebKey, bot mẫu tự đọc danh sách mới, không cần sửa nút bấm. `providerCount` chỉ đếm nền tảng đang cung cấp link; nếu Get Key bị tắt hoặc chưa cấu hình nhà cung cấp, GET vẫn trả danh sách gói nhưng có `enabled: false`, `providerCount: 0` và `providers: []` (miễn là secret của bot đã được cấu hình).

#### `POST /api/getkey/bot` — tạo link vượt đầu tiên

Gửi header `Content-Type: application/json` và body:

```json
{
  "provider": "azlink",
  "plan": "pro",
  "requestId": "tg:123456:987654"
}
```

| Trường | Bắt buộc | Ý nghĩa |
|---|---|---|
| `provider` | Có | `providers[].id` từ danh mục, ví dụ `azlink` |
| `plan` | Có | `plans[].id` từ danh mục, ví dụ `pro` |
| `requestId` | Không | Mã chống tạo trùng, dài 1–80 ký tự gồm chữ, số, `:`, `_`, `-`. Nên dùng `tg:<bot_id>:<update_id>` |

Ví dụ phản hồi `201 Created`:

```json
{
  "ok": true,
  "link": "https://azlink.io/s/abc123",
  "provider": "azlink",
  "providerLabel": "Azlink",
  "plan": "pro",
  "planLabel": "Pro",
  "linksRequired": 2,
  "maxDevices": 3,
  "keyDurationDays": 1,
  "sessionDurationMinutes": 40,
  "expiresAt": "2026-12-24T12:40:00.000Z"
}
```

`link` là link đầu tiên; bot không nhận mã key. `expiresAt` là hạn hoàn tất lượt nhận theo UTC; `keyDurationDays` chỉ bắt đầu tính sau khi WebKey cấp key. Gửi lại cùng `requestId`, nền tảng và gói khi lượt chưa dùng sẽ trả `200` với cùng link và thời hạn. Sau khi người dùng hoàn tất bước đầu, nhấn lệnh mới để tạo lượt khác.

Khi lỗi, đọc trường `error` trong JSON. Ví dụ: `{"error":"Hạng key không hợp lệ."}`.

| HTTP | Ý nghĩa |
|---|---|
| `400` | Nền tảng, gói, JSON hoặc `requestId` không hợp lệ |
| `401` | Thiếu hoặc sai secret của bot |
| `409` | Link đang được tạo, hoặc `requestId` đã dùng với đầu vào khác hay lượt đã hoàn tất link đầu tiên |
| `410` | Lượt nhận vẫn còn trong bộ nhớ nhưng đã hết hạn |
| `415` | POST thiếu `Content-Type: application/json` |
| `424` | Nhà cung cấp không tạo được link; có thể thử lại sau |
| `429` | Vượt giới hạn yêu cầu; chờ theo header `Retry-After` (giây) |
| `503` | Chưa bật API/tính năng nhận key, hoặc máy chủ đang bận |

Bot gửi link trong chat riêng bằng nút URL Telegram. Lượt nhận gắn với trình duyệt đầu tiên quay về qua link; người dùng tiếp tục các bước còn lại và nhận key trên WebKey. Nút mở link trên web vẫn theo quy tắc 1 phút, còn link gửi qua bot theo hạn 20/40/60 phút của lượt nhận. Không gửi link cá nhân vào nhóm hoặc chuyển tiếp cho người khác.

#### Cấu hình bot trên VPS

1. Tạo secret riêng bằng `openssl rand -hex 32`. Đặt giá trị này vào `GETKEY_BOT_TOKEN` trên Altare rồi redeploy WebKey. Giữ `GETKEY_BASE_URL`, `ADMIN_KEY` và token của các nền tảng đang dùng. Bot không cần các khóa này.
2. Sao chép [`examples/telegram_getkey.py`](examples/telegram_getkey.py) vào thư mục dành cho bot trên VPS. Trong thư mục đó:

   ```bash
   python3 -m venv .venv
   .venv/bin/pip install 'python-telegram-bot>=22,<23'
   ```

3. Đặt các biến sau trong môi trường chạy bot (nếu dùng file env, đặt quyền `600`):

   ```dotenv
   TELEGRAM_BOT_TOKEN=<token-cua-BotFather>
   WEBKEY_BASE_URL=https://cetustech-webkey.go.altare.global
   GETKEY_BOT_TOKEN=<secret-giong-tren-Altare>
   ```

   Ví dụ chạy bằng file `.env` trên VPS:

   ```bash
   chmod 600 .env
   set -a
   . ./.env
   set +a
   .venv/bin/python telegram_getkey.py
   ```

4. Nhắn riêng bot: gửi `/getkey link4m pro`, `/getkey azlink sieucapvippro`, hoặc `/start` rồi bấm **Get Key**. Nếu bot của bạn đang chạy, thêm các handler trong ví dụ vào tiến trình hiện có; không chạy thêm một tiến trình polling dùng cùng token Telegram. Khi chạy lâu dài bằng systemd, dùng `EnvironmentFile` và đặt `ExecStart` thành đường dẫn tuyệt đối tới `.venv/bin/python telegram_getkey.py`.

Có thể kiểm tra WebKey từ VPS trước khi bật bot:

```bash
curl -sS "$WEBKEY_BASE_URL/api/getkey/bot" \
  -H "Authorization: Bearer $GETKEY_BOT_TOKEN"

curl -sS "$WEBKEY_BASE_URL/api/getkey/bot" \
  -H "Authorization: Bearer $GETKEY_BOT_TOKEN" \
  -H 'Content-Type: application/json' \
  --data '{"provider":"azlink","plan":"pro","requestId":"test:pro:1"}'
```

### Xác thực key (cho app/client)

`POST /api/verify`

```json
{
  "key": "PLUS-XXXX-XXXX-XXXX",
  "deviceId": "DEVICE-001",
  "deviceName": "PC Văn phòng"
}
```

Phản hồi hợp lệ trả về `valid: true`, hạng (`plus`, `pro` hoặc `sieucapvippro`), hạn dùng và số thiết bị. Nếu vượt giới hạn thiết bị sẽ trả lỗi.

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

## Deploy lên Altare (Docker App)

URL đang dùng: **https://cetustech-webkey.go.altare.global**

Repo GitHub: https://github.com/Chungg222/webkey  
Image: `ghcr.io/chungg222/webkey:latest`

Mỗi lần push lên `main`, workflow `.github/workflows/docker-publish.yml` sẽ build và push image mới lên GHCR. Sau đó vào trang quản lý app trên Altare và dùng tính năng **Update/Restart/Redeploy** để lấy image `latest`.

Cấu hình app:

| Mục | Giá trị |
|---|---|
| Image | `ghcr.io/chungg222/webkey:latest` |
| Port | `3000` |
| Data folder | `/data` |
| `ADMIN_KEY` | chuỗi bảo mật bạn tự đặt |
| `PORT` | `3000` |
| `HOST` | `0.0.0.0` |
| `DATA_DIR` | `/data` |

Kiểm tra sau khi deploy:

```text
https://cetustech-webkey.go.altare.global/api/health
```

Kết quả mong đợi: `{"ok":true,...}`.

> Dữ liệu key nằm trong `/data/keys.json` của Data folder. Giữ nguyên Data folder khi redeploy để không mất key. Key tạo trên máy local (`./data/keys.json`) **không tự động xuất hiện** trên production.

> Domain riêng `cetustech.loc.cc` hiện **không dùng** do DNS `_acme-challenge` không phân giải ổn định khi cấp SSL. Dùng URL Altare ở trên.

## Ghi chú bảo mật khi public

- **Bật `ADMIN_KEY`** trước khi public; nếu không, bất kỳ ai có link cũng có thể tạo/xóa key.
- Khi bật `ADMIN_KEY`, web buộc nhập khóa trước khi vào bảng quản trị; khóa chỉ giữ trong phiên trình duyệt hiện tại.
- API quản lý chỉ nhận admin key qua header `x-admin-key`; có rate limit cho API và giới hạn thử sai ADMIN_KEY.
- Không commit `data/keys.json` hay `.env` lên GitHub (đã có trong `.gitignore`).
- Sao lưu `data/keys.json` định kỳ.

## Cấu trúc

```text
webkey/
  server.js                         # API + static server
  public/
    index.html                      # Giao diện
    styles.css                      # Theme dark glass
    app.js                          # Logic frontend + hiệu ứng
  data/
    keys.json                       # Dữ liệu key (tự tạo khi chạy)
  .github/workflows/docker-publish.yml
  Dockerfile
```
