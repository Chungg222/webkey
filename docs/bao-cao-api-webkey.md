# Báo cáo tích hợp API WebKey: lấy link vượt và xác minh key

- **Ngày:** 26/12/2026
- **Địa chỉ máy chủ:** `https://cetustech-webkey.go.altare.global`
- **Đối tượng:** bot Telegram chạy trên VPS và ứng dụng cần xác minh key.

## 1. Tổng quan

WebKey có hai luồng riêng: **lấy link để người dùng nhận key** và **xác minh key đã được cấp**.

| API | Bên gọi | Xác thực | Kết quả |
|---|---|---|---|
| `GET /api/getkey/bot` | Bot hoặc máy chủ tích hợp | `Authorization: Bearer <GETKEY_BOT_TOKEN>` | Danh mục nền tảng và gói |
| `POST /api/getkey/bot` | Bot hoặc máy chủ tích hợp | `Authorization: Bearer <GETKEY_BOT_TOKEN>` | Link vượt đầu tiên của một lượt nhận key |
| `POST /api/verify` | Ứng dụng cần kiểm tra key | Key và `deviceId` trong JSON | Key hợp lệ hay không, gói, hạn dùng và số thiết bị |
| `GET /api/license/public-key` | Ứng dụng kiểm tra chữ ký | Không cần secret | Khóa công khai Ed25519 trên bản WebKey có ký phản hồi |
| `GET /api/health` | Công cụ giám sát | Không cần secret | Trạng thái máy chủ và phiên bản |

**Trạng thái lần kiểm tra 26/12/2026:** `/api/health` và `/api/license/public-key` trên Altare trả `200`; Get Key công khai đang bật với Azlink. Để dùng API bot hoặc Link4m trên Altare, cần triển khai image có hỗ trợ tính năng tương ứng và cấu hình token trước khi kiểm thử từ VPS.

### Các gói Get Key

| ID | Tên hiển thị | Số link phải vượt | Thiết bị tối đa | Thời hạn hoàn tất lượt | Hạn key kể từ lúc cấp |
|---|---|---:|---:|---:|---:|
| `plus` | Plus | 1 | 1 | 20 phút | 1 ngày |
| `pro` | Pro | 2 | 3 | 40 phút | 1 ngày |
| `sieucapvippro` | Siêu cấp VIP Pro | 4 | 5 | 60 phút | 2 ngày |

Thời hạn hoàn tất lượt tính từ lúc tạo lượt nhận. Nút mở mỗi link trên trang `/getkey` chỉ hiện tối đa 1 phút. Đây là thời gian **hiển thị nút**, không làm mất hiệu lực của link đã mở trong thời hạn 20/40/60 phút. Sau hạn hoàn tất, quay về sẽ báo timeout và WebKey không cấp key cho lượt đó. Key đã cấp tuân theo `expiresAt` của key.

## 2. Cấu hình kết nối từ VPS

1. Tạo secret riêng cho API bot, ví dụ `openssl rand -hex 32`. Đặt cùng giá trị `GETKEY_BOT_TOKEN` trên Altare và VPS. Đây là secret WebKey xác thực bot; `TELEGRAM_BOT_TOKEN` từ BotFather chỉ dùng để kết nối Telegram.
2. Trên Altare, duy trì `ADMIN_KEY`, `GETKEY_BASE_URL=https://cetustech-webkey.go.altare.global` và Data folder `/data`. Dùng `AZLINK_API_TOKEN` cho Azlink và `LINK4M_API_TOKEN` (mục **Tool → Developers API**) cho Link4m; chỉ nền tảng có token mới xuất hiện. `GETKEY_ALLOW_UNVERIFIED_REDIRECTS=false` sẽ tắt tính năng Get Key. Bot không cần biết `ADMIN_KEY` hay token của các nền tảng.
3. Trên VPS, đặt các biến dưới đây trong môi trường của tiến trình bot. Thay giá trị minh họa bằng giá trị thật.

   ```dotenv
   WEBKEY_BASE_URL=https://cetustech-webkey.go.altare.global
   GETKEY_BOT_TOKEN=<secret-giong-tren-Altare>
   TELEGRAM_BOT_TOKEN=<token-tu-BotFather>
   ```

Bot gọi WebKey qua HTTPS từ VPS, không cần cookie và không cần header `Origin`. Các ví dụ `curl` bên dưới giả định hai biến `WEBKEY_BASE_URL` và `GETKEY_BOT_TOKEN` đã được nạp vào shell. Mẫu bot và lệnh cài đặt nằm tại [examples/telegram_getkey.py](../examples/telegram_getkey.py) và [README](../README.md#cấu-hình-bot-trên-vps).

## 3. Lấy danh mục nền tảng và gói

Gọi `GET /api/getkey/bot` khi người dùng gửi `/getkey` không có tham số hoặc bấm nút **Get Key**.

```bash
curl -sS "$WEBKEY_BASE_URL/api/getkey/bot" \
  -H "Authorization: Bearer $GETKEY_BOT_TOKEN"
```

Ví dụ `200 OK`:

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

- Dùng `label` để hiển thị, còn `id` để gửi yêu cầu. Danh sách gói hiện áp dụng cho mọi nền tảng được liệt kê. Khi WebKey thêm nền tảng, bot có thể tự hiện nút mới từ `providers`.
- `providerCount` đếm nền tảng đang sẵn sàng trong cấu hình WebKey. `planCount` là số gói WebKey công bố. Nếu secret bot hợp lệ nhưng Get Key chưa bật, GET trả `enabled: false`, `providerCount: 0`, `providers: []`; danh sách gói vẫn có.

## 4. Tạo link vượt đầu tiên

Với `/getkey link4m pro`, bot gửi `provider=link4m`, `plan=pro`. Với `/getkey azlink sieucapvippro`, gửi `provider=azlink`, `plan=sieucapvippro`. Nút chọn gói gọi cùng API.

```bash
curl -sS "$WEBKEY_BASE_URL/api/getkey/bot" \
  -H "Authorization: Bearer $GETKEY_BOT_TOKEN" \
  -H 'Content-Type: application/json' \
  --data '{"provider":"azlink","plan":"pro","requestId":"tg:123456:987654"}'
```

| Trường | Bắt buộc | Giá trị |
|---|---|---|
| `provider` | Có | ID từ `providers`, ví dụ `azlink` |
| `plan` | Có | ID từ `plans`, ví dụ `pro` |
| `requestId` | Không | Chuỗi 1–80 ký tự, chỉ gồm chữ, số, `:`, `_`, `-`. Dùng `tg:<bot_id>:<update_id>` để một cập nhật Telegram không tạo trùng link khi gửi lại. |

Ví dụ `201 Created`:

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
  "expiresAt": "2026-12-26T12:40:00.000Z"
}
```

`link` và ngày giờ trên chỉ để minh họa. Bot gửi `link` dưới dạng nút **Mở link vượt** trong chat riêng. Người dùng hoàn tất từng bước trong cùng trình duyệt. Lượt nhận gắn với trình duyệt đầu tiên quay về qua link; WebKey tiếp tục các bước và hiển thị key sau bước cuối. Bot không nhận key hoặc token Azlink trong phản hồi. Không chia sẻ link lượt nhận vào nhóm hoặc chuyển tiếp cho người khác.

Cùng `requestId`, `provider` và `plan` sẽ nhận `200` với cùng link và `expiresAt` nếu chưa hoàn tất bước đầu. Dùng ID mới cho yêu cầu mới. Bộ nhớ chống trùng chỉ tồn tại trong tiến trình WebKey và không dùng để khôi phục các lượt cũ sau khi khởi động lại.

### Lỗi API lấy link

| HTTP | Ý nghĩa và cách xử lý |
|---|---|
| `400` | Sai ID nền tảng/gói, JSON hoặc `requestId`. Đọc `error`; làm mới danh mục nếu ID không còn được hỗ trợ. |
| `401` | Thiếu hoặc sai `GETKEY_BOT_TOKEN`. Kiểm tra secret trên VPS có khớp Altare không. |
| `409` | Link đang được tạo, mã yêu cầu bị dùng cho đầu vào khác, hoặc lượt đã qua bước đầu. Chỉ thử lại cùng mã khi lỗi báo đang tạo. |
| `410` | Lượt còn trong bộ nhớ nhưng hết hạn. Người dùng cần tạo lượt mới. |
| `415` | POST chưa dùng `Content-Type: application/json`. |
| `424` | Nhà cung cấp trả lỗi hoặc không trả link hợp lệ. Đọc `error`; chưa có link để gửi. |
| `429` | Vượt giới hạn yêu cầu. Chờ số giây trong header `Retry-After`. |
| `503` | API bot hoặc Get Key chưa được cấu hình, hoặc máy chủ đang bận. Xem `error` để phân biệt. |

## 5. Xác minh và kích hoạt key trong ứng dụng

Sau khi người dùng sao chép key từ WebKey, ứng dụng gọi `POST /api/verify`. API này không yêu cầu `GETKEY_BOT_TOKEN` hay `ADMIN_KEY`.

```bash
curl -sS "$WEBKEY_BASE_URL/api/verify" \
  -H 'Content-Type: application/json' \
  --data '{"key":"PRO-ABCD-EFGH-IJKL","deviceId":"app-install-demo-001","deviceName":"PC Văn phòng"}'
```

Thay key minh họa bằng key thật. Không dùng một `deviceId` chung cho tất cả người dùng.

| Trường | Bắt buộc | Ý nghĩa |
|---|---|---|
| `key` | Có | Mã license, 4–64 ký tự chữ, số và dấu `-`. WebKey chuẩn hóa thành chữ hoa. |
| `deviceId` | Có | ID ổn định cho bản cài đặt hoặc thiết bị, tối đa 200 ký tự sau chuẩn hóa. Lưu lại để tái sử dụng khi xác minh. |
| `deviceName` | Không | Tên hiển thị, tối đa 120 ký tự; mặc định `Unknown device`. |
| `product` | Không | Nhãn sản phẩm trên bản có ký phản hồi; mặc định theo `LICENSE_PRODUCT`, hiện là `pr-surf-ext`. Đây không phải điều kiện phân quyền key theo từng sản phẩm. |

**Lần xác minh hợp lệ đầu tiên từ `deviceId` mới sẽ đăng ký thiết bị và chiếm một chỗ.** Các lần sau với cùng `deviceId` cập nhật lần sử dụng gần nhất, không chiếm thêm chỗ. Khi đã đầy, ID mới bị từ chối; thiết bị đã đăng ký vẫn xác minh được nếu key còn hiệu lực.

Ví dụ `200 OK` (phần `license` của bản có chữ ký được trình bày ở mục 6):

```json
{
  "ok": true,
  "valid": true,
  "key": "PRO-ABCD-EFGH-IJKL",
  "plan": "pro",
  "status": "active",
  "expiresAt": "2026-12-27T12:00:00.000Z",
  "isPermanent": false,
  "maxDevices": 3,
  "deviceCount": 1,
  "device": {
    "id": "app-install-demo-001",
    "name": "PC Văn phòng",
    "activatedAt": "2026-12-26T12:03:00.000Z",
    "lastSeenAt": "2026-12-26T12:03:00.000Z"
  }
}
```

Chỉ coi API xác minh thành công khi HTTP là `200` và `valid === true`. `deviceCount` là số thiết bị đã đăng ký cho key, không phải số thiết bị đang online. Key vĩnh viễn trả `isPermanent: true` và `expiresAt: null`.

| HTTP | Trường hợp |
|---|---|
| `400` | Key sai định dạng, thiếu `deviceId` hoặc JSON không hợp lệ |
| `403` | Key đã hết hạn, bị thu hồi hoặc thiết bị mới vượt giới hạn; phân biệt bằng `error` và `status` nếu có |
| `404` | Không tìm thấy key |
| `429` | Quá nhiều yêu cầu; chờ theo `Retry-After` |
| `5xx` hoặc lỗi mạng | Chưa xác minh được; cho thử lại và không hiển thị lỗi này như “key không tồn tại” |

Ví dụ lỗi hết chỗ thiết bị: `{"ok":false,"valid":false,"error":"Đã đạt giới hạn số thiết bị","plan":"pro","status":"active","maxDevices":3,"deviceCount":3}`. Trong trường hợp này, `status: "active"` nói về key; thiết bị mới vẫn bị từ chối.

## 6. Xác minh chữ ký phản hồi nếu ứng dụng sử dụng license có ký

Bản `1.2.0` đang chạy trên Altare cung cấp `GET /api/license/public-key`, trả `alg`, `product` và `publicKey`. Phản hồi `/api/verify` thành công ở bản này có thêm `license` với `alg`, `product`, `token`, `sig` và `publicKey`.

- Dùng khóa công khai tin cậy từ cấu hình của ứng dụng hoặc lấy từ **origin WebKey đã cấu hình** qua HTTPS. Không dùng giá trị `publicKey` của chính phản hồi đang được xác minh làm nguồn tin cậy duy nhất.
- Xác minh `license.sig` bằng Ed25519, trên UTF-8 của `license.token` được tuần tự hóa giống WebKey: sắp xếp tên trường của mỗi object, không thêm khoảng trắng, giữ nguyên thứ tự mảng. Khóa công khai là DER/SPKI mã hóa Base64URL; `sig` cũng là Base64URL. Dùng thư viện Ed25519 có sẵn trong nền tảng.
- Sau khi chữ ký hợp lệ, đối chiếu `deviceId`, `key`, `product`, `plan` và `status`, đồng thời kiểm tra `exp`. `iat` và `exp` là UNIX timestamp theo **giây**. Hạn của token có ký mặc định khoảng 20 phút và không vượt quá hạn key. Đây là hạn của chứng từ xác minh, khác cả hạn hoàn tất Get Key và hạn key.
- Nếu ứng dụng yêu cầu chữ ký, phản hồi thiếu `license` phải được xử lý theo chính sách của ứng dụng. Một số bản local có thể không có route khóa công khai; dùng cùng bản backend với môi trường dự kiến triển khai khi kiểm thử phần này.

## 7. Kiểm tra triển khai theo thứ tự

1. Gọi `/api/health`. Nếu không có `200`, kiểm tra trạng thái app và cổng trên Altare trước.
2. Từ VPS, gọi `GET /api/getkey/bot` có Bearer token. Kiểm tra `enabled: true` và `providerCount` lớn hơn 0.
3. Gọi `POST /api/getkey/bot` cho Plus. Kiểm tra có `link` và `expiresAt`; mở link trong trình duyệt để lấy key thật.
4. Gọi `/api/verify` với key đó và `deviceId` thử nghiệm ổn định. Gọi lại với cùng ID để xác nhận `deviceCount` không tăng. Nếu thử ID thứ hai với Plus, API phải trả `403` vì vượt giới hạn.
5. Nếu API lấy link trả `424`, xem `error` và dòng log `[getkey] Link4m:` hoặc `[getkey] Azlink:` trên Altare. Nếu chỉ bot gặp `401`, kiểm tra `GETKEY_BOT_TOKEN` trước khi chỉnh cấu hình nhà cung cấp.

Giới hạn hiện tại: một IP có tối đa 300 yêu cầu API trong 15 phút; `/api/verify` còn có giới hạn 120 yêu cầu/phút/IP. GET và POST cho bot dùng chung giới hạn 30 yêu cầu/phút/IP và 90 yêu cầu/phút toàn tiến trình. Dữ liệu key lưu trên `/data/keys.json`; tiến độ vượt link nằm trong bộ nhớ và mất khi app khởi động lại.
