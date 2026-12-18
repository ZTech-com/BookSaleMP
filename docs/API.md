# KitobBor tashqi API (v1)

Do'kon o'z dasturidan (1C, kassa, sayt) narx va qoldiqni yangilaydi, buyurtmalarni o'qiydi.
To'liq tavsif (OpenAPI 3): `https://DOMEN/v1/openapi.json`. Uni Postman yoki Swagger Editor ga yuklash mumkin.

## Kalit

Do'kon egasi Mini App da: "Kitob sotaman" → "Tashqi API" → nom yozib "Kalit yaratish".
Kalit `kb_` bilan boshlanadi va faqat bir marta ko'rinadi. Har so'rovda sarlavhada yuboriladi:

```
Authorization: Bearer kb_...
```

- Ko'pi bilan 5 ta faol kalit. Keraksizini "Bekor qilish" bilan o'chiring.
- Kalit faqat `/v1` da ishlaydi. Do'kon egasi almashsa yoki platforma API ni o'chirsa, kalit ishlamaydi.
- Bir kalitga daqiqasiga 120 so'rov. Oshsa, `429`.
- Kalit noto'g'ri bo'lsa `401`: `{"error":"unauthorized","message":"..."}`.

Pul hamma joyda **tiyinda**: 45 000 so'm = `4500000`.

## Kitoblar ro'yxati

```
GET /v1/offers?page=0
GET /v1/offers?page=0&barcode=9789943000000
```

Sahifada 100 ta. Javob: `{"items":[...],"total":N}`. Har birida `id`, `bookId`, `title`, `barcode`, `condition`, `status`, `price`, `salePrice`, `quantity`, `weightGrams`, `branches` (filiallar bo'yicha son), `updatedAt`.

## Narx va qoldiqni yangilash

```
PATCH /v1/offers/{id}
Content-Type: application/json

{"price": 5000000, "salePrice": null, "quantity": 10}
```

Bitta yoki bir nechta maydon. `quantity` jami son: farqi asosiy filialga qo'shiladi yoki filiallardan ayiriladi. O'zgarish do'kon egasi nomidan, "API" sababi bilan jurnalga yoziladi. Javob: `{"ok":true}`.

Xato: `400` (noto'g'ri qiymat, matn `message` da), `404` (kitob boshqa do'konniki yoki yo'q).

## Buyurtmalar

```
GET /v1/orders?page=0
GET /v1/orders?page=0&status=NEW
GET /v1/orders?page=0&since=2026-12-20T00:00:00Z
```

`since` shu vaqtdan keyin o'zgarganlarni beradi: har 5 daqiqada so'rash uchun qulay. Har buyurtmada `code`, `status`, `method`, `payment`, `paid`, `itemsTotal`, `deliveryFee`, `total`, `region` va kitoblar (`offerId`, `title`, `barcode`, `quantity`, `price`).

Xaridor ismi, telefoni va manzili API da berilmaydi. Buyurtmani qabul qilish va topshirish botda va Mini App da qoladi.

## Misol (curl)

```
curl -H "Authorization: Bearer $KITOBBOR_KEY" https://DOMEN/v1/offers?page=0
curl -X PATCH -H "Authorization: Bearer $KITOBBOR_KEY" -H "Content-Type: application/json" \
  -d '{"quantity": 7}' https://DOMEN/v1/offers/OFFER_ID
```
