# Simulador fiscal

Finanzas → «Abrir Simulador» (`/admin/finanzas/simulador`). Estima qué ganaría KevPhones estando de alta como autónomo en Canarias.

**Es exclusivamente informativo.** Solo lee: no guarda nada en la base de datos, no registra los impuestos simulados como gastos y no cambia ningún resultado de Finanzas. No es una liquidación ni sustituye a una gestoría.

## Qué incluye

| Pestaña | Contenido |
|---|---|
| Resumen | Mes en curso frente a los dos objetivos, dispositivos necesarios, año, configuración, calendario y reserva de IRPF |
| Histórico | Mes, trimestre, año o intervalo, con lo registrado y lo simulado por separado |
| Previsión | Un mes tipo: beneficio, capital, unidades para cada objetivo, punto de equilibrio y comparativa de vendedores |
| Calculadora | Un dispositivo: precio máximo de compra, precio mínimo de venta y base fiscal del ITP editable |

## Cálculos

Todo se calcula en céntimos en `src/lib/finance/simulator.ts`.

- **Beneficio registrado:** el de `getMonthlyResults`, la misma función que usa Inicio. `loadSimulatorLedger` compara los dos resultados mes a mes; si no coinciden, no se muestra ninguna cifra.
- **ITP:** base × tipo × porcentaje de compras a particulares. Solo resta el de los dispositivos vendidos; el del stock espera a su venta.
- **Beneficio antes de IRPF:** registrado − ITP − cuota de autónomo − gestoría.
- **Reserva de IRPF:** porcentaje de ese beneficio; con pérdidas, cero.
- **Beneficio neto:** lo anterior menos la reserva de IRPF y, si se simulan, las averías y devoluciones.
- **Dinero disponible:** beneficio neto menos lo que queda de la reserva para garantías. La reserva paga primero las averías y devoluciones, así que ningún euro se resta dos veces.
- **Precio máximo de compra:** (venta − margen objetivo) / (1 + ITP).

Caso de referencia: 35 dispositivos comprados a 550 € y vendidos a 650 €, con 400 € de gastos, dejan 1.505 € netos y 980 € disponibles.

## Valores iniciales

ITP 5,5 % · IRPF 20 % · autónomo 100 €/mes · gestoría 60 €/mes · garantía 15 € por vendido · objetivos de 1.500 € netos y 1.500 € disponibles · margen objetivo 100 € · 100 % de compras a particulares.

Las averías y devoluciones vienen desactivadas, y sus porcentajes son solo un ejemplo. Los cambios se guardan en el navegador (`localStorage`), por lo que no se comparten entre dispositivos.

## Referencias, comprobadas en diciembre de 2026

- **Tipo general del ITP para bienes muebles, 5,5 %:** artículo 31.1.d del [Decreto Legislativo 1/2009](https://www.boe.es/buscar/act.php?id=BOC-j-2009-90008#a31), modificado por la Ley 9/2025.
- **Declaración mensual conjunta de las compras a particulares para revender:** [artículo 39 septies](https://www.boe.es/buscar/act.php?id=BOC-j-2009-90008#a3-4) de la misma norma.
- **Pagos fraccionados de IRPF en 2027 (modelo 130):** [novedades de la Agencia Tributaria](https://sede.agenciatributaria.gob.es/Sede/ayuda/calendario-contribuyente/calendario-contribuyente-2027/novedades-ano.html). El simulador las explica, pero no las aplica.

Si cambia una norma, hay que revisar `DEFAULT_SETTINGS` y los textos de `SettingsForm.tsx` y `SummaryTab.tsx`.

## Limitaciones

- La base de datos no guarda si el vendedor es particular o profesional. Ninguna compra se da por exenta: se aplica el porcentaje configurado.
- No calcula IGIC ni otros impuestos o recargos.
- Las cuotas cuentan por meses naturales desde el primero con actividad.

## Pruebas

```bash
node --test tests/tax-simulator.test.mjs
```
