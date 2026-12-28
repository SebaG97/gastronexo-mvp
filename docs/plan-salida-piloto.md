# Gastronexo — Plan de salida a producción y piloto

Estado al 28/12/2026: MVP funcional integrado a `main` por [PR #3](https://github.com/SebaG97/gastronexo-mvp/pull/3), con [CI posterior al merge aprobada](https://github.com/SebaG97/gastronexo-mvp/actions/runs/52310045407). Se inició la misión 9.9: [preflight local de despliegue](mision-9.9-preflight.md) aprobado. DigitalOcean responde 401 en el contexto disponible; no se ha desplegado ni creado infraestructura.

## Misión 9.9 · Infraestructura y salida a producción

Usar la configuración `.do/app.yaml` y seguir [la guía DigitalOcean](despliegue-digitalocean.md). La cuenta y el presupuesto del proyecto deben confirmarse antes de crear recursos con costo. No reutilizar bases, Spaces ni servicios de Parks u otros proyectos sin autorización.

### Puerta de publicación

- [x] `npm run qa:checkout`, `npm run build` y `npm run qa` exitosos (CI run 52306652736).
- [x] Integrar PR #3 con GitHub Actions verde; CI de `main` aprobada en run 52310045407.
- [ ] Integrar y verificar en CI los ajustes del preflight 9.9; confirmar el commit definitivo a desplegar.
- [ ] Confirmar cuenta de DigitalOcean, región, presupuesto y responsable de operación.
- [ ] Validar el spec contra la cuenta, verificar si ya existen app, cluster PostgreSQL y Space de Gastronexo.
- [ ] Crear o reutilizar recursos autorizados: PostgreSQL administrado, Space/CDN, App Platform. Configurar secretos por el panel, nunca en Git, y verificar TLS con el certificado de la base.
- [ ] Configurar Resend (dominio remitente verificado) y Telegram (bot y destino autorizados); enviar avisos de prueba.
- [ ] Revisar logs del job de migración, salud de API y conexión con PostgreSQL, carga de fotos y persistencia después de redespliegue.
- [ ] Probar con una organización de ensayo: tienda/compra, pedido, reserva, comanda, entrega, venta, invitación y recuperación de cuenta; verificar aislamiento de una segunda organización.
- [ ] Verificar respaldo automatizado y realizar una prueba de restauración a un destino separado; documentar rollback y responsable.
- [ ] Hacer pruebas de compra y descarga de PDF en Android/iOS y navegador de escritorio.

No importar las organizaciones ni credenciales demo de desarrollo a producción. No iniciar pagos o pedidos reales hasta completar esta puerta.

## Misión 10.1 · Alta de Soluciones Gastronómicas

La vista previa de la misión 8.9 ya dispone de 18 productos identificados con fotos, logo y precios **de ejemplo**. No son datos autorizados para operar. El material original está en `material-cliente/` (no se versiona en Git).

### Datos a obtener y confirmar con el cliente

| Dato | Responsable | Estado inicial |
| --- | --- | --- |
| Correo del titular, operadores y roles | Cliente | Pendiente de confirmar |
| Catálogo definitivo, nombre, fotos y categoría | Cliente | Vista previa disponible |
| Precio, unidad, peso de bolsa, cortes y recargos | Cliente | Pendiente |
| Materias primas, proveedores y costos de compra | Cliente | Pendiente |
| Recetas, rendimiento, depósito y stock inicial | Cliente | Pendiente |
| Dirección de retiro, horarios y contacto | Cliente | Pendiente |
| Zonas, costo de delivery, pedido mínimo y pagos | Cliente | Pendiente |
| Canal de avisos, destinatarios y criterio de comanda | Cliente | Pendiente |

### Orden de carga

1. Crear la organización definitiva desde la aplicación de producción e invitar usuarios; nunca usar contraseñas de demo.
2. Configurar depósito, categorías, tipos de corte, proveedores, clientes y productos; cargar precios/stock reales con aprobación del propietario.
3. Configurar las recetas y validar rendimientos con una producción de prueba.
4. Cargar fotos/logo, contacto, zonas, pagos y pedido mínimo; revisar la vista móvil antes de publicar el catálogo.
5. Probar como propietario, operador, lector y comprador; capacitar al equipo en el flujo pedido → confirmación → preparación → comanda → entrega → venta, compras, mermas y ajustes.
6. Registrar el acta de aceptación y la fecha de comienzo del piloto con el cliente. Si todavía no está listo, dejar la tienda sin publicar.

## Misión 10.2 · Piloto de 30 días

No empieza hasta que 9.9 y 10.1 estén aprobadas. Durante el piloto, el cliente valida que GastroNexo le permite operar con seguridad; no asumir que el software reemplaza sus comprobantes fiscales, su contabilidad o el control de cobros.

| Semana | Objetivo | Evidencias |
| --- | --- | --- |
| 1 | Arranque y acompañamiento | Pedidos reales, reservas y entregas correctas; problemas de uso |
| 2 | Operación habitual | Compras, producción, mermas y diferencia de inventario |
| 3 | Estabilidad | Errores, tiempos de respuesta, avisos y restauración documentada |
| 4 | Cierre y evaluación | Satisfacción del dueño/operadores, backlog priorizado y decisión de continuidad |

Registro de incidencias recomendado: fecha/hora, organización, módulo, escenario, impacto, pedido o documento (sin datos sensibles), pasos para reproducir, responsable, estado y validación. Separar bloqueantes operativos de mejoras comerciales.

### Cierre del piloto

- [ ] El cliente puede realizar el ciclo operativo sin asistencia permanente.
- [ ] No hay pérdidas/duplicados de pedidos ni inconsistencias de stock sin investigar.
- [ ] Los incidentes críticos se corrigieron y verificaron.
- [ ] El propietario revisó los resultados y decidió si continúa.
- [ ] Se acuerdan condiciones comerciales y soporte antes de incorporar más clientes.

Dejar para después del piloto las funcionalidades de SaaS comercial (panel de administración global, planes/suscripciones, exportaciones y reportes ampliados), salvo que aparezca un bloqueo real.
