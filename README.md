# WebKey

Web quản lý & xác thực key (Plus/Pro) chạy bằng Node.js + Express, lưu dữ liệu cục bộ tại `data/keys.json`. Giao diện tiếng Việt theo phong cách 3D glass/neon, có hiệu ứng mượt và hỗ trợ `prefers-reduced-motion`.

## Tính năng

- Giao diện quản trị 3D: nền grid perspective, orb chuyển động, glass panel, neon, thẻ key 3D, tilt theo con trỏ, reveal khi cuộn, ripple nút bấm
- Tạo key Plus / Pro, có thể nhập key tùy chỉnh
- Chọn thời hạn: 7/30/90/180/365 ngày, tùy chỉnh số ngày hoặc **vĩnh viễn**
- Gia hạn key (cộng dồn ngày) hoặc chuyển sang vĩnh viễn
- Giới hạn số thiết bị (`maxDevices`) cho mỗi key
- Thu hồi / mở lại key
- Reset thiết bị đã kích hoạt
- Xóa key
- Lọc theo hạng, trạng thái và tìm kiếm theo key/ghi chú
- API xác thực cho app/client: `POST /api/verify`
- Bảo vệ trang quản trị bằng `ADMIN_KEY`; API `/api/verify` luôn public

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

Ví dụ (PowerShell):

```powershell
$env:ADMIN_KEY="mat-khau-admin-manh"
$env:PORT="3000"
npm start
```

> Khi bật `ADMIN_KEY`, mở web và bấm nút **"Khóa admin"** ở góc phải trên để nhập key. Key được lưu trong `localStorage` của trình duyệt với tên `webkey_admin_key`.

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

Phản hồi hợp lệ trả về `valid: true`, hạng (`plus/pro`), hạn dùng, số thiết bị. Nếu vượt giới hạn thiết bị sẽ trả lỗi.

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
- Không commit `data/keys.json` hay `.env` lên GitHub (đã có trong `.gitignore`).
- Sao lưu `data/keys.json` định kỳ.
- Nếu cần nhiều admin / audit log / rate limit / chống brute-force, nên nâng cấp thêm DB + auth + logging.

## Cấu trúc

```text
webkey/
  server.js                         # API + static server
  public/
    index.html                      # Giao diện
    styles.css                      # Theme 3D glass/neon
    app.js                          # Logic frontend + hiệu ứng
  data/
    keys.json                       # Dữ liệu key (tự tạo khi chạy)
  .github/workflows/docker-publish.yml
  Dockerfile
```
