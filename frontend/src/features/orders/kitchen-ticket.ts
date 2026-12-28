// Mision 9.7: contenido de la comanda (sin precios, telefono ni direccion) y su PDF. La vista
// previa y el PDF salen de los mismos datos.
import type { Content } from 'pdfmake/interfaces'
import type { OrderDetail, ProductUnit } from '../../shared/lib/auth-api'
import { formatDateOnly } from '../../shared/lib/dates'
import { formatQuantity, fulfillmentLabelByKey } from './orders-format'

/** [singular, plural] */
const ticketUnits: Record<ProductUnit, [string, string]> = {
  unit: ['u.', 'u.'],
  kg: ['kg', 'kg'],
  g: ['g', 'g'],
  l: ['L', 'L'],
  ml: ['ml', 'ml'],
  box: ['caja', 'cajas'],
  portion: ['porción', 'porciones'],
}

export function buildKitchenTicket(order: OrderDetail) {
  const zone = order.fulfillmentType === 'delivery' ? order.deliveryZoneName : null
  return {
    orderNumber: order.orderNumber,
    when: order.requestedDeliveryDate
      ? `Para el ${formatDateOnly(order.requestedDeliveryDate)}`
      : 'Sin fecha de entrega',
    fulfillment: fulfillmentLabelByKey[order.fulfillmentType ?? 'arrange'] + (zone ? ` · ${zone}` : ''),
    customer: order.contactName ?? order.customerName,
    notes: order.notes,
    items: order.items.map((item) => ({
      id: item.id,
      quantity: `${formatQuantity(item.quantity)} ${ticketUnits[item.productUnitSnapshot][Number(item.quantity) > 1 ? 1 : 0]}`,
      name: item.productNameSnapshot,
      cut: item.cutNameSnapshot,
    })),
    // El total de renglones permite notar si falta una hoja.
    count: `${order.items.length} ${order.items.length === 1 ? 'renglón' : 'renglones'}`,
  }
}

/**
 * La fuente del PDF (Roboto) tiene las letras del español y del guarani, pero no el signo ₲ ni
 * emojis. Un emoji puede ser una indicacion ("sin cebolla"): se marca, no se borra.
 */
function pdfText(value: string) {
  return value
    .replace(/₲/g, 'Gs.')
    .replace(/(?:(?![©®™])\p{Extended_Pictographic}|\p{Regional_Indicator}|\p{Emoji_Modifier}|[‍⃣️])+/gu, '[emoji]')
}

/** pdfmake y sus fuentes pesan: se descargan recien al generar el primer PDF. */
async function loadPdfMake() {
  const [library, fonts] = await Promise.all([
    import('pdfmake/build/pdfmake.min'),
    import('pdfmake/build/vfs_fonts'),
  ])
  // Es CommonJS: Vite deja el modulo en `default`, pero los tipos de pdfmake no lo declaran.
  const pdfMake = (library as unknown as { default: typeof library }).default
  pdfMake.addVirtualFileSystem(fonts.default)
  return pdfMake
}

export async function downloadKitchenTicket(order: OrderDetail) {
  const pdfMake = await loadPdfMake()
  const ticket = buildKitchenTicket(order)
  const createdAt = new Date().toLocaleString('es-PY', { dateStyle: 'short', timeStyle: 'short' })

  const line = (width: number): Content => ({
    canvas: [{ type: 'line', x1: 0, y1: 0, x2: 515, y2: 0, lineWidth: width }],
    margin: [0, 6, 0, 6],
  })
  const notes: Content[] = ticket.notes
    ? [
        {
          table: {
            widths: ['*'],
            body: [[{ text: [{ text: 'Notas: ', bold: true }, pdfText(ticket.notes)], margin: [6, 5, 6, 5] }]],
          },
          layout: { hLineWidth: () => 1.5, vLineWidth: () => 1.5 },
          margin: [0, 10, 0, 0],
        },
      ]
    : []

  await pdfMake
    .createPdf({
      pageSize: 'A4',
      pageMargins: [40, 40, 40, 55],
      info: { title: `Comanda ${ticket.orderNumber}` },
      defaultStyle: { font: 'Roboto', fontSize: 13 },
      // Las hojas se pueden separar: cada una lleva el numero de pedido.
      footer: (page, pages) => ({
        columns: [
          { text: `${ticket.count} · Generado ${createdAt}` },
          { text: `${ticket.orderNumber} · hoja ${page} de ${pages}`, alignment: 'right' },
        ],
        fontSize: 10,
        margin: [40, 18, 40, 0],
      }),
      content: [
        {
          columns: [
            { text: 'Comanda', margin: [0, 7, 0, 0] },
            { text: ticket.orderNumber, bold: true, fontSize: 20, alignment: 'right' },
          ],
        },
        line(1),
        { text: ticket.when, bold: true, fontSize: 16 },
        line(1),
        { text: pdfText(ticket.fulfillment), bold: true },
        { text: `Cliente: ${pdfText(ticket.customer)}` },
        // Antes de los productos: en un pedido largo, al final pueden pasar desapercibidas.
        ...notes,
        line(2),
        {
          table: {
            widths: [14, '*'],
            dontBreakRows: true,
            body: ticket.items.map((item) => [
              { canvas: [{ type: 'rect', x: 0, y: 3, w: 12, h: 12, lineWidth: 1.2 }] },
              {
                stack: [
                  { text: [{ text: `${item.quantity} `, bold: true }, pdfText(item.name)] },
                  ...(item.cut ? [{ text: `Corte: ${pdfText(item.cut)}`, bold: true }] : []),
                ],
                fontSize: 15,
                margin: [4, 0, 0, 0],
              },
            ]),
          },
          layout: {
            hLineWidth: (index) => (index === 0 ? 0 : 0.7),
            hLineStyle: () => ({ dash: { length: 3, space: 2 } }),
            vLineWidth: () => 0,
            paddingLeft: () => 0,
            paddingTop: () => 6,
            paddingBottom: () => 6,
          },
        },
      ],
    })
    .download(`comanda-${ticket.orderNumber}.pdf`)
}
