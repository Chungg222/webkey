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

Khách truy cập `/getkey` để chọn nền tảng vượt link và gói key. Hiện có `layma.net`; nền tảng đã chọn được giữ trong suốt lượt nhận key. Bảng quản trị vẫn sử dụng `ADMIN_KEY`; trang nhận key không yêu cầu khóa quản trị.

| Gói | Số link | Thiết bị tối đa | Hạn từ khi cấp |
|---|---:|---:|---:|
| Plus | 1 | 1 | 1 ngày |
| Pro | 2 | 3 | 1 ngày |
| Siêu cấp VIP Pro (`sieucapvippro`) | 4 | 5 | 2 ngày |

Để bật trên Altare, đặt `ADMIN_KEY`, giữ nguyên Data folder `/data` và cấu hình các biến sau:

| Biến | Giá trị |
|---|---|
| `LAYMA_API_TOKEN` | Token mới từ mục Developer API của Layma. Chỉ đặt trên máy chủ. |
| `GETKEY_BASE_URL` | `https://cetustech-webkey.go.altare.global` (chỉ origin, không thêm `/getkey`) |
| `GETKEY_ALLOW_UNVERIFIED_REDIRECTS` | Mặc định `true`: cấp key dựa trên lượt quay về cùng phiên. Đặt `false` để tắt cấp key tự động. |

WebKey gọi chế độ **Liên kết nhanh** của `https://api.layma.net/quicklink` trên máy chủ và đọc địa chỉ chuyển hướng từ header `Location`. Mỗi bước dùng một địa chỉ tạm một lần (`/getkey/return/<mã>`); link dự phòng quay về `/getkey` mà không ghi nhận hoàn tất. WebKey tự mở link Layma đầu tiên ngay khi tạo xong và tự mở các link tiếp theo trong cùng tab. Sau bước cuối, trang hiện key để sao chép. Người dùng cần hoàn tất luồng trong cùng trình duyệt trong vòng 45 phút. Tiến độ đang thực hiện sẽ mất nếu app khởi động lại; key đã cấp được lưu trong cùng `keys.json` với key tạo thủ công.

Tài liệu Layma chỉ mô tả API tạo link rút gọn. WebKey dựa trên mã quay về một lần gắn với phiên trình duyệt; Layma không gửi xác nhận độc lập cho WebKey qua luồng này. WebKey giới hạn số yêu cầu theo IP và toàn tiến trình.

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
