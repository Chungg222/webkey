import math
import os
from datetime import datetime, timezone

import httpx
from telegram import InlineKeyboardButton, InlineKeyboardMarkup, Update
from telegram.ext import Application, CallbackQueryHandler, CommandHandler, ContextTypes


WEBKEY_BASE_URL = os.environ["WEBKEY_BASE_URL"].rstrip("/")
GETKEY_BOT_TOKEN = os.environ["GETKEY_BOT_TOKEN"]
USAGE = "Cách dùng: /getkey <nền tảng> <gói>, ví dụ /getkey azlink pro. Gửi /getkey để xem danh mục."
PRIVATE_CHAT = "Hãy nhắn riêng cho bot để nhận link cá nhân."


class WebKeyError(Exception):
    pass


async def request_webkey(payload=None):
    try:
        async with httpx.AsyncClient(timeout=15, follow_redirects=False) as http:
            response = await http.request(
                "GET" if payload is None else "POST",
                f"{WEBKEY_BASE_URL}/api/getkey/bot",
                headers={"Authorization": f"Bearer {GETKEY_BOT_TOKEN}"},
                json=payload,
            )
        data = response.json()
    except (httpx.HTTPError, ValueError):
        raise WebKeyError("Không nhận được phản hồi JSON từ WebKey. Hãy thử lại sau.") from None
    if not isinstance(data, dict) or not response.is_success or not data.get("ok"):
        error = data.get("error") if isinstance(data, dict) else None
        raise WebKeyError(error or f"WebKey trả lỗi HTTP {response.status_code}.")
    return data


async def show_menu(update, provider_id=None):
    query = update.callback_query
    reply = query.edit_message_text if query else update.effective_message.reply_text
    try:
        catalog = await request_webkey()
    except WebKeyError as error:
        await reply(str(error))
        return

    providers = catalog["providers"]
    if not catalog["enabled"] or not providers:
        await reply("WebKey chưa có nền tảng nhận link đang hoạt động.")
        return
    selected = next((provider for provider in providers if provider["id"] == provider_id), None)
    if provider_id is None and len(providers) == 1:
        selected = providers[0]
    if selected is None:
        buttons = [
            [InlineKeyboardButton(provider["label"], callback_data=f"getkey:{provider['id']}")]
            for provider in providers
        ]
        await reply(f"Chọn nền tảng ({catalog['providerCount']}):", reply_markup=InlineKeyboardMarkup(buttons))
        return

    buttons = [
        [InlineKeyboardButton(
            f"{plan['label']} · {plan['linksRequired']} link",
            callback_data=f"getkey:{selected['id']}:{plan['id']}",
        )]
        for plan in catalog["plans"]
    ]
    if len(providers) > 1:
        buttons.append([InlineKeyboardButton("Đổi nền tảng", callback_data="getkey")])
    await reply(f"Chọn gói cho {selected['label']}:", reply_markup=InlineKeyboardMarkup(buttons))


async def send_getkey(update, context, provider, plan):
    message = update.effective_message
    try:
        data = await request_webkey({
            "provider": provider,
            "plan": plan,
            "requestId": f"tg:{context.bot.id}:{update.update_id}",
        })
    except WebKeyError as error:
        await message.reply_text(str(error))
        return

    expiry = datetime.fromisoformat(data["expiresAt"].replace("Z", "+00:00"))
    minutes = math.ceil(max(0, (expiry - datetime.now(timezone.utc)).total_seconds()) / 60)
    keyboard = InlineKeyboardMarkup([[InlineKeyboardButton("Mở link vượt", url=data["link"])]])
    await message.reply_text(
        f"{data['providerLabel']} · {data['planLabel']} · {data['linksRequired']} link · Còn khoảng {minutes} phút.\n"
        f"Key dùng tối đa {data['maxDevices']} thiết bị trong {data['keyDurationDays']} ngày kể từ lúc cấp.\n"
        "Hãy mở link trong cùng một trình duyệt và đừng chuyển tiếp link cá nhân.",
        reply_markup=keyboard,
    )


async def start(update: Update, context: ContextTypes.DEFAULT_TYPE):
    if update.effective_chat.type != "private":
        return
    keyboard = InlineKeyboardMarkup([[InlineKeyboardButton("Get Key", callback_data="getkey")]])
    await update.effective_message.reply_text("Bấm Get Key để chọn gói.", reply_markup=keyboard)


async def getkey(update: Update, context: ContextTypes.DEFAULT_TYPE):
    if update.effective_chat.type != "private":
        await update.effective_message.reply_text(PRIVATE_CHAT)
    elif not context.args:
        await show_menu(update)
    elif len(context.args) == 2:
        await send_getkey(update, context, *(arg.lower() for arg in context.args))
    else:
        await update.effective_message.reply_text(USAGE)


async def getkey_button(update: Update, context: ContextTypes.DEFAULT_TYPE):
    query = update.callback_query
    await query.answer()
    if update.effective_chat.type != "private":
        return
    _, *selection = query.data.split(":")
    if len(selection) == 2:
        await send_getkey(update, context, *selection)
    else:
        await show_menu(update, *selection)


if __name__ == "__main__":
    if not WEBKEY_BASE_URL.startswith("https://"):
        raise SystemExit("WEBKEY_BASE_URL phải dùng HTTPS.")
    app = Application.builder().token(os.environ["TELEGRAM_BOT_TOKEN"]).build()
    app.add_handler(CommandHandler("start", start))
    app.add_handler(CommandHandler("getkey", getkey))
    app.add_handler(CallbackQueryHandler(getkey_button, pattern=r"^getkey(?::[a-z0-9_-]+(?::[a-z0-9_-]+)?)?$"))
    app.run_polling()
