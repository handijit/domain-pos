// The module's Turkish words, in one place: the refusals (what happened and what to do), the
// field messages, the ways to pay and the slip's headings. A program replaces any of them through
// the service's `texts` option; `{name}` marks a value filled in.

const POS_TEXTS = {
  errors: {
    invalid: "Bilgiler eksik ya da hatalı. İşaretli alanları düzeltin.",
    notFound: "{record} bulunamadı. Liste yenilenmiş olabilir; yeniden açın.",
    cartStatus: "Bu satış {status}; bu işlem yapılamaz.",
    cartEmpty: "Satışta ürün yok. Önce ürün okutun.",
    tooManyLines: "Bir satışta en çok {max} satır olabilir.",
    unitTwice: "“{name}” bu satışta zaten var.",
    fixedQuantity:
      "“{name}” terazi etiketiyle eklendi; miktarı ve fiyatı değiştirilemez. Satırı silip yeniden tartın.",
    notPriced: "{message}",
    paymentMissing: "Ödeme eksik: {remaining} daha alınmalı.",
    paymentOver:
      "Ödeme toplamdan {excess} fazla. Para üstü yalnız nakitten verilir; öteki ödemeleri düşürün.",
    paymentMismatch: "Ödemelerin toplamı {total} olmalı; girilen {paid}.",
    customerRequired: "Veresiye için müşteri seçin.",
    oneOnAccount: "Bir satışta tek veresiye satırı olabilir.",
    reasonRequired: "{warning} Devam etmek için gerekçe yazın.",
    requestReused:
      "Bu işlem numarası başka bir kayıtta kullanılmış. Ekranı yenileyip yeniden deneyin.",
    notSale: "Yalnız tamamlanmış bir satıştan iade alınır.",
    returnExceeds: "“{name}” için en çok {left} iade alınabilir.",
    refundOverPaid:
      "{method} ile en çok {left} geri verilebilir; satışta bu yolla daha fazlası alınmamış.",
    otherSession:
      "Satışın kasa günü kapanmış; iptal edilemez. Bunun yerine iade alın.",
    hasReturns: "Bu satıştan iade alınmış; iptal edilemez. Kalanı iade alın.",
    exchangeReturn:
      "Bu iade bir değişimin parçası. Değişimde yapılan satışı iptal edin; iade de birlikte geri alınır.",
  },
  records: {
    cart: "Satış",
    line: "Satır",
  },
  statuses: {
    open: "açık",
    held: "beklemede",
    completed: "tamamlandı",
    voided: "iptal edildi",
    cancelled: "vazgeçildi",
  },
  methods: {
    cash: "Nakit",
    card: "Kart",
    transfer: "Havale",
    meal_card: "Yemek kartı",
    account: "Veresiye",
    other: "Diğer",
    exchange: "Değişim",
  },
  fields: {
    required: "Bu alan zorunlu.",
    tooLong: "En çok {max} karakter olabilir.",
    invalidValue: "Geçerli bir değer girin.",
    invalidRef:
      "Kayıt türü <paket>.<varlık> biçiminde ve kimliğiyle birlikte olmalı.",
    wholeNumber: "{min} ile {max} arasında bir tam sayı girin.",
    invalidDate: "Geçerli bir tarih girin (GG.AA.YYYY).",
    invalidMethod: "Bu programda olmayan bir ödeme şekli.",
    invalidCurrency: "Tanımlı bir para birimi seçin.",
    rateRequired: "Kur girin.",
    onAccountLira: "Veresiye yalnız lirayla yazılır.",
    amountTooLarge: "Tutar çok büyük; miktarı ve fiyatı denetleyin.",
    exchangeSale: "Değişim yalnız satışta yapılır.",
    oneUnit: "Tekil ürün bir adettir.",
    duplicate: "Aynı satır iki kez yazılmış.",
    list: "En az bir satır, en çok {max} satır girin.",
  },
  print: {
    slipName: "Satış fişi (80 mm)",
    titles: {
      sale: "Satış",
      purchase: "Alış",
      return: "İade",
    },
    date: "Tarih",
    staff: "Kasiyer",
    customer: "Müşteri",
    returnOf: "İade edilen satış",
    subtotal: "Ara toplam",
    discount: "İndirim",
    cartDiscount: "Satış indirimi",
    total: "Toplam",
    vat: "KDV %{rate}",
    outsideVatBase: "KDV matrahı dışında",
    change: "Para üstü",
    dueOn: "Son ödeme",
    voided: "İPTAL EDİLDİ",
    notice: "Mali değeri yoktur, bilgi amaçlıdır.",
  },
};

/** The module's words. */
type PosTexts = typeof POS_TEXTS;

/** A program's replacements: any group, any sentence. */
type PosTextOverrides = {
  [Group in keyof PosTexts]?: {
    [Key in keyof PosTexts[Group]]?: PosTexts[Group][Key] extends string
      ? string
      : Partial<PosTexts[Group][Key]>;
  };
};

/** Lays one level of words over another; a word left out or undefined keeps the first. */
const layOver = (
  words: Readonly<Record<string, unknown>>,
  own: Readonly<Record<string, unknown>> | undefined
): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(words).map(([key, word]) => {
      const given = own?.[key];
      return [
        key,
        typeof word === "string"
          ? (given ?? word)
          : layOver(
              word as Record<string, unknown>,
              given as Record<string, unknown> | undefined
            ),
      ];
    })
  );

/** The module's words with a program's replacements over them. */
const mergePosTexts = (overrides?: PosTextOverrides): PosTexts =>
  layOver(POS_TEXTS, overrides) as PosTexts;

/** A sentence with its `{name}` marks filled in; a mark without a value stays as it is. */
const fillText = (
  template: string,
  values: Readonly<Record<string, string | number>> = {}
): string =>
  template.replace(/\{(\w+)\}/g, (mark, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : mark
  );

export { fillText, mergePosTexts, POS_TEXTS };
export type { PosTextOverrides, PosTexts };
