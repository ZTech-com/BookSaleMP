/**
 * Viloyat bo'yicha tuman va shaharlar: manzil yozishda tavsiya sifatida chiqadi.
 * Ro'yxat majburiy emas: yangi tuman ochilsa yoki nom o'zgarsa, xaridor o'zi yozadi va buyurtma baribir qabul qilinadi.
 */
export const DISTRICTS: Record<string, readonly string[]> = {
  TAS: ['Bektemir', 'Chilonzor', 'Mirobod', 'Mirzo Ulug‘bek', 'Olmazor', 'Sergeli', 'Shayxontohur', 'Uchtepa', 'Yakkasaroy', 'Yangihayot', 'Yashnobod', 'Yunusobod'],
  TO: [
    'Angren', 'Bekobod', 'Bo‘ka', 'Bo‘stonliq', 'Chinoz', 'Chirchiq', 'Nurafshon', 'Ohangaron', 'Olmaliq', 'Oqqo‘rg‘on', 'Ozod', 'Parkent', 'Piskent', 'Qibray', 'Quyi Chirchiq',
    'O‘rta Chirchiq', 'Toshkent tumani', 'Yangiyo‘l', 'Yuqori Chirchiq', 'Zangiota',
  ],
  AN: [
    'Andijon shahri', 'Andijon tumani', 'Asaka', 'Baliqchi', 'Bo‘ston', 'Buloqboshi', 'Izboskan', 'Jalaquduq', 'Xo‘jaobod', 'Xonobod', 'Qo‘rg‘ontepa', 'Marhamat', 'Oltinko‘l',
    'Paxtaobod', 'Shahrixon', 'Ulug‘nor',
  ],
  BU: ['Buxoro shahri', 'Buxoro tumani', 'Kogon', 'Olot', 'G‘ijduvon', 'Jondor', 'Qorako‘l', 'Qorovulbozor', 'Peshku', 'Romitan', 'Shofirkon', 'Vobkent'],
  FA: [
    'Farg‘ona shahri', 'Farg‘ona tumani', 'Marg‘ilon', 'Qo‘qon', 'Quvasoy', 'Beshariq', 'Bog‘dod', 'Buvayda', 'Dang‘ara', 'Furqat', 'Qo‘shtepa', 'Quva', 'Oltiariq', 'Rishton',
    'So‘x', 'Toshloq', 'Uchko‘prik', 'O‘zbekiston', 'Yozyovon',
  ],
  JI: ['Jizzax shahri', 'Arnasoy', 'Baxmal', 'Do‘stlik', 'Forish', 'G‘allaorol', 'Sharof Rashidov', 'Mirzacho‘l', 'Paxtakor', 'Yangiobod', 'Zafarobod', 'Zarbdor', 'Zomin'],
  QA: [
    'Qarshi shahri', 'Qarshi tumani', 'Shahrisabz', 'Chiroqchi', 'Dehqonobod', 'G‘uzor', 'Kasbi', 'Kitob', 'Koson', 'Ko‘kdala', 'Mirishkor', 'Muborak', 'Nishon', 'Qamashi',
    'Yakkabog‘', 'Shahrisabz tumani',
  ],
  NW: ['Navoiy shahri', 'Zarafshon', 'G‘ozg‘on', 'Karmana', 'Konimex', 'Navbahor', 'Nurota', 'Qiziltepa', 'Tomdi', 'Uchquduq', 'Xatirchi'],
  NG: [
    'Namangan shahri', 'Namangan tumani', 'Chortoq', 'Chust', 'Davlatobod', 'Kosonsoy', 'Mingbuloq', 'Norin', 'Pop', 'To‘raqo‘rg‘on', 'Uchqo‘rg‘on', 'Uychi', 'Yangiqo‘rg‘on',
    'Yangi Namangan',
  ],
  SA: [
    'Samarqand shahri', 'Samarqand tumani', 'Kattaqo‘rg‘on', 'Bulung‘ur', 'Ishtixon', 'Jomboy', 'Kattaqo‘rg‘on tumani', 'Qo‘shrabot', 'Narpay', 'Nurobod', 'Oqdaryo',
    'Pastdarg‘om', 'Paxtachi', 'Payariq', 'Toyloq', 'Urgut',
  ],
  SI: ['Guliston', 'Shirin', 'Yangiyer', 'Boyovut', 'Guliston tumani', 'Mirzaobod', 'Oqoltin', 'Sardoba', 'Sayxunobod', 'Sirdaryo tumani', 'Xovos'],
  SU: [
    'Termiz', 'Termiz tumani', 'Angor', 'Bandixon', 'Boysun', 'Denov', 'Jarqo‘rg‘on', 'Qiziriq', 'Qumqo‘rg‘on', 'Muzrabot', 'Oltinsoy', 'Sariosiyo', 'Sherobod', 'Sho‘rchi', 'Uzun',
  ],
  XO: ['Urganch', 'Xiva', 'Urganch tumani', 'Bog‘ot', 'Gurlan', 'Xazorasp', 'Xonqa', 'Qo‘shko‘pir', 'Shovot', 'Tuproqqal’a', 'Yangiariq', 'Yangibozor', 'Xiva tumani'],
  QR: [
    'Nukus', 'Nukus tumani', 'Amudaryo', 'Beruniy', 'Bo‘zatov', 'Chimboy', 'Ellikqal’a', 'Kegeyli', 'Mo‘ynoq', 'Qanliko‘l', 'Qorao‘zak', 'Qo‘ng‘irot', 'Shumanay', 'Taxiatosh',
    'Taxtako‘pir', 'To‘rtko‘l', 'Xo‘jayli',
  ],
};
