# Misión 9.7 - Comanda solo en PDF

## Decisión

La comanda **no se imprime: se descarga en PDF**. Ya no hace falta definir una impresora. Reemplaza la impresión de la 9.4.

## Cómo queda

En el detalle del pedido, **Comanda** abre la vista previa y **Descargar PDF** baja `comanda-PED-000012.pdf`.

- **Se quitó:** el botón Imprimir, la elección de papel, el formato de 80 mm y los estilos de impresión.
- **Contenido:** el mismo de antes, sin precios, teléfono ni dirección, y con las notas antes que los productos.
- **Hojas:** A4. Cada una lleva el número de pedido, "hoja X de Y", el total de renglones y la hora en que se generó. Ningún producto queda cortado entre dos hojas.
- **Datos actuales:** se piden al abrir la ventana **y otra vez al descargar**. Si el pedido se canceló, avisa y no descarga. Si no hay conexión, tampoco descarga datos viejos.

## Detalles técnicos

- **pdfmake 0.3.15** (MIT). El PDF se genera en el navegador. La librería y las fuentes (unos 780 kB comprimidos) se cargan recién al descargar el primer PDF, así que no demoran la apertura de la consola. La tienda no las usa.
- **Letras:** la fuente Roboto incluye las del español y el guaraní (ẽ, ĩ, ũ, ỹ, g̃). No tiene ₲ ni emojis:
  - ₲ sale como "Gs.".
  - Los emojis salen como **"[emoji]"**. No se borran porque pueden ser una indicación: por ejemplo, 🚫🧅 puede querer decir "sin cebolla". La vista previa los muestra.
- `kitchen-ticket.ts` arma los datos que usan la vista previa y el PDF. `KitchenTicketModal.tsx` es la ventana.
- No cambian la API ni la base de datos.

## Verificación

Con `npm run qa -- comanda`: **91 de 91**, en 1440 y 390 px. La prueba **lee el texto del PDF descargado** (con `pdfjs-dist`, solo en `qa/`):

- nombre del archivo, tamaño A4, contenido, orden de las notas y datos que no tienen que aparecer;
- español, guaraní, ₲ y emojis;
- pedido editado o cancelado con la ventana abierta, y descarga sin conexión con reintento;
- 42 renglones: están todos, y cada hoja tiene su número;
- la librería no se carga antes de usarla, y la impresión nunca se abre.

También se repitieron `nuevo-pedido` (108 de 108) y `regresion` (44 de 44). `npm audit --omit=dev` en la consola y `npm audit` en `qa/`: 0 vulnerabilidades.

**No verificado:** la descarga en un celular físico y en Safari o Firefox. No se repitieron las pruebas de accesos (9.2), porque no se modificó ese código.

**Revisión del 28/12/2026:** la API y la consola compilan con la 9.7 y los cambios de la 9.8. Desde Desktop Commander se volvió a ejecutar el paquete de comanda/duplicados/fechas: **91/91**. También pasaron las restantes pruebas de accesos, nuevo pedido y regresión final (ver misión 9.8). No se alteraron las funcionalidades de comanda en la 9.8. CI completa aprobada en el [run 52306652736](https://github.com/SebaG97/gastronexo-mvp/actions/runs/52306652736), con 91/91 verificaciones de comanda. Pendientes: publicación en `main` y descarga en dispositivos físicos/Safari/Firefox.
