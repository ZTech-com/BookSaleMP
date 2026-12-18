import { type Api, InputFile } from 'grammy';
import type { SendAd } from './broadcast.ts';
import type { ChannelSender } from './channel.ts';
import type { SendMessage } from './outbox.ts';

const media = (photo: { fileId: string } | { body: Buffer }) => ('fileId' in photo ? photo.fileId : new InputFile(photo.body, 'rasm.jpg'));
const rows = (buttons: { text: string; data: string }[]) => ({ inline_keyboard: buttons.map((b) => [{ text: b.text, callback_data: b.data }]) });

export const notifier = (api: Api): SendMessage => async (telegramId, { text, buttons }) => {
  await api.sendMessage(Number(telegramId), text, { parse_mode: 'HTML', reply_markup: rows(buttons) });
};

/** Sinov xabari (API) va tarqatish (worker) bitta yo'ldan ketadi: odam sinovda nimani ko'rsa, hammaga aynan shu boradi. */
export const adSender = (api: Api): SendAd => async (telegramId, { text, photo, buttons }) => {
  const options = { parse_mode: 'HTML' as const, reply_markup: rows(buttons) };
  if (!photo) {
    await api.sendMessage(Number(telegramId), text, options);
    return undefined;
  }
  return (await api.sendPhoto(Number(telegramId), media(photo), { caption: text, ...options })).photo.at(-1)?.file_id;
};

export const channelSender = (api: Api): ChannelSender => ({
  async send(chatId, { text, photo, button }) {
    const options = { parse_mode: 'HTML' as const, reply_markup: { inline_keyboard: [[button]] } };
    if (!photo) return { messageId: (await api.sendMessage(Number(chatId), text, { ...options, link_preview_options: { is_disabled: true } })).message_id };
    const sent = await api.sendPhoto(Number(chatId), media(photo), { caption: text, ...options });
    return { messageId: sent.message_id, fileId: sent.photo.at(-1)?.file_id };
  },
  async setButton(chatId, messageId, button) {
    await api.editMessageReplyMarkup(Number(chatId), messageId, { reply_markup: { inline_keyboard: [[button]] } });
  },
});
