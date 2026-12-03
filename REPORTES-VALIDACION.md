# Verificación de Reportes de DTC Stage comercial

## Seguridad y funcionamiento sin conexión

El servidor filtra costos y comisiones de las respuestas de sesión, ventas, inventario, órdenes y devoluciones. Los reportes también validan el permiso independiente de exportación. Las transacciones conservan su costo en PostgreSQL y las ventas en línea toman el valor del inventario en el servidor.

El POS mantiene una referencia de valoración cifrada para usar el último costo consultado antes de la venta sin conexión. Está vinculada al negocio, al producto y a la fecha de emisión. Si una venta en cola proviene de una versión sin referencia válida, el costo queda sin registro y Reportes indica que los datos son insuficientes. Esto evita usar el costo actual como si fuese el histórico.

La caché operativa local guarda un catálogo sin costos, datos mínimos del turno y ventas pendientes separadas por negocio y usuario. La reapertura sin conexión usa un perfil limitado al POS con vigencia local de 12 horas desde la última actualización de la copia. Una revocación no puede llegar a un navegador desconectado. El servidor exige los permisos vigentes al intentar sincronizar. Los registros pendientes se conservan por usuario al cerrar sesión.

## Rendimiento local

Mediciones en PostgreSQL aislado con Chrome y una compilación de producción local. La carga comprende 90 % ventas, 5 % órdenes entregadas y 5 % pagos de reparaciones, distribuidos en 360 días. Los tiempos incluyen la solicitud, la respuesta y su lectura en el navegador.

| Operaciones | Rango anual, cuatro solicitudes | Rango mensual | Respuesta anual |
| ---: | ---: | ---: | ---: |
| 10.000 | 69–124 ms | 62 ms | 30.586 bytes |
| 50.000 | 745–802 ms | 734 ms | 31.232 bytes |
| 100.000 | 2.513–2.719 ms | 2.554 ms | 31.855 bytes |

El proceso local del servidor ocupaba aproximadamente 140 MB de memoria residente en la medición posterior. No se midió el pico de memoria ni la concurrencia de producción. La consulta de órdenes de la muestra mayor tardó aproximadamente 13 ms según PostgreSQL. El cálculo reutiliza fechas formateadas y el índice de ventas de origen al construir los tramos del gráfico. El historial actual de ventas sigue almacenado como un documento por negocio y es el principal límite de crecimiento para intervalos cortos.

La prueba de volumen descubrió una renumeración de arranque que podía producir números duplicados al superar tres dígitos. Se retiró ese proceso histórico y el que rellenaba fechas de finalización con la última edición. El arranque ya no altera esos campos históricos.

## TypeScript pendiente

La compilación de Vinext funciona. La verificación global de TypeScript mantiene errores previos en tipos de respuestas JSON de POS, Caja, Nómina, Órdenes y Devoluciones, parámetros con tipos implícitos, declaraciones de PapaParse, tipos DOM en la impresión de Inventario y una importación terminada en .ts en la conciliación anterior. Estos problemas se pueden abordar en una revisión de tipado separada.
