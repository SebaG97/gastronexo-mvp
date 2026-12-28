# Pruebas de punta a punta

Con Docker Desktop abierto, desde la raíz:

```bash
npm run qa                # todas
npm run qa -- regresion   # solo las que contienen ese texto en el nombre
npm run qa:checkout       # pruebas unitarias de persistencia de intentos, sin Docker
npm run qa:deploy         # valida envs de la spec de App Platform sin .env, Docker ni credenciales reales
```

La primera vez instala Playwright y pdfjs-dist (para leer los PDF) y, si hace falta, Chromium. Después compila la API y la web, y corre las pruebas. Si algo falla, el comando termina con error.

| Prueba | Qué cubre |
| --- | --- |
| `accesos-api` | Invitaciones, contraseñas, permisos y cierre de sesiones (9.2) |
| `accesos-web` | Las mismas funciones en el navegador (9.2) |
| `nuevo-pedido` | Cargar y editar pedidos: precios, entrega, clientes y falta de stock (9.3) |
| `comanda-duplicados-fechas` | Comanda en PDF (contenido, hojas y letras del guaraní), pedidos sin duplicar (consola y tienda) y fechas con la API en UTC (9.4, 9.6 y 9.7) |
| `regresion` | Un negocio nuevo desde cero: de crear la cuenta a entregar un pedido de la tienda, permisos y las 12 pantallas; reintentos tras recarga, navegación, cambios de carrito/dirección y segundo pedido legítimo (9.5, 9.6 y 9.8) |

El workflow `.github/workflows/qa.yml` prepara Node 22, dependencias, Chromium y Docker Compose en GitHub Actions. Sus resultados deben verificarse antes de publicar; nunca usa credenciales o datos reales.

## Cómo funcionan

- **No usan la base de desarrollo.** Cada una crea su propia base en el contenedor `gastronexo-postgres` (`gastronexo_qa…` o `gastronexo_ui…`) y la borra al terminar, aunque falle. Si se interrumpe, la próxima corrida la vuelve a crear.
- **Sin servicios reales.** `npm run qa` vacía las credenciales de Telegram y Resend y guarda las fotos en el disco. Los emails van a un servidor falso.
- **Puertos** 3192 a 3200, 5194, 5196, 5198 y 5200. No chocan con `npm run dev`.
- **Capturas:** quedan en la carpeta temporal que se muestra al final. No modifican `docs/visual-qa/`.
- **Navegador:** en 1440 y 390 px. La regresión también usa 1024 px y los temas claro y oscuro.

## Para agregar casos

- **Probá los formularios por la pantalla y con los opcionales vacíos.** Los datos cargados por la API no muestran lo que manda la consola. Así se escaparon los errores de clientes, proveedores y compras.
- **Verificá en la base, no solo en el aviso.** Puede seguir en pantalla el de la acción anterior.
- **Probá las fechas con la API en UTC**, como en producción.
