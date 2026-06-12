export interface CatalogItem {
  key: string
  name: string
  amountCents: number
  category: string
}

export const CATALOG: Record<string, CatalogItem> = {
  'usb-c-hub': {
    key: 'usb-c-hub',
    name: 'USB-C Hub 7-in-1',
    amountCents: 4200,
    category: 'computer_software_stores',
  },
  'mech-keyboard': {
    key: 'mech-keyboard',
    name: 'Mechanical Keyboard Pro',
    amountCents: 7500,
    category: 'computer_software_stores',
  },
  sticker: {
    key: 'sticker',
    name: 'AgentPay Sticker Pack',
    amountCents: 300,
    category: 'computer_software_stores',
  },
}

export const DEMO_MERCHANT = {
  domain: 'shop.example.com',
  name: 'AgentPay Demo Shop',
  category: 'computer_software_stores',
}
