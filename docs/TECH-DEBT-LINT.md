# Deuda técnica: errores de lint preexistentes

**Estado medido el 13-12-2026 en `main` (`299080c`), antes de la integración del feed de Meta.**

`npm run lint` falla con **205 problemas: 129 errores y 76 avisos** (20 errores se pueden corregir automáticamente con `--fix`). La integración del catálogo de Meta no añade ni corrige ninguno: el recuento es idéntico antes y después. Corregirlos es una tarea independiente y no forma parte de esa integración.

Consecuencia práctica: cualquier comprobación automática que exija `npm run lint` en verde (por ejemplo, la integración automática de AI Agency OS) fallará hasta que se pague esta deuda.

## Errores por regla (129)

| Regla | Errores | Notas |
| --- | --- | --- |
| `@typescript-eslint/no-explicit-any` | 87 | Tipos `any` en acciones, páginas del admin y componentes. |
| `prefer-const` | 20 | Corregibles con `--fix`. |
| `react-hooks/set-state-in-effect` | 9 | `setState` síncrono dentro de `useEffect` (reglas del React Compiler). |
| `@next/next/no-html-link-for-pages` | 5 | `<a href="/...">` en lugar de `<Link>`. |
| `react/no-unescaped-entities` | 4 | Comillas sin escapar en JSX. |
| `react-hooks/rules-of-hooks` | 3 | Hooks llamados de forma condicional. **Prioritario:** puede causar errores en tiempo de ejecución. |
| `react-hooks/immutability` | 1 | Variable usada antes de declararse o mutada durante el render. |

## Avisos por regla (76)

| Regla | Avisos |
| --- | --- |
| `@typescript-eslint/no-unused-vars` | 45 |
| `@next/next/no-img-element` | 22 |
| `react-hooks/exhaustive-deps` | 6 |
| `@next/next/no-page-custom-font` | 3 |

## Archivos con más errores

| Archivo | Errores |
| --- | --- |
| `src/app/admin/page.tsx` | 18 |
| `src/app/admin/stock/[id]/page.tsx` | 14 |
| `src/app/admin/stock/page.tsx` | 6 |
| `src/actions/devices.ts` | 6 |
| `src/components/admin/stock/StoryGeneratorModal.tsx` | 7 |
| `src/components/public/quote/IphoneQuoteFlow.tsx` | 5 |
| `src/components/public/sell/SellDeviceForm.tsx` | 5 |
| `src/components/admin/stock/StockList.tsx` | 4 |
| `src/components/admin/stock/DeviceDetail.tsx` | 4 |
| `src/app/admin/clientes/[id]/page.tsx` | 4 |

Otros ~40 archivos tienen 1–3 errores cada uno (`npm run lint` muestra la lista completa).

## Plan sugerido (tareas separadas)

1. `react-hooks/rules-of-hooks` (3) y `react-hooks/immutability` (1): revisar y corregir primero, porque pueden ser fallos reales.
2. `prefer-const` (20): `npx eslint --fix` sobre esos archivos y revisar el diff.
3. `react-hooks/set-state-in-effect` (9) y `no-html-link-for-pages` (5): correcciones pequeñas, con prueba manual de cada pantalla.
4. `no-explicit-any` (87): tipar por módulos (acciones → páginas del admin → componentes), en varias tareas pequeñas.
5. Cuando el lint esté en verde, hacerlo obligatorio en CI.
