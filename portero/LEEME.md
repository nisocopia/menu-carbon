# El portero

Un programa pequeño que corre en Cloudflare (un *Worker*, plan gratis). Está
en la puerta de la nube y hace dos cosas:

1. **Los comensales pasan por él.** Su celular no tiene cuenta, así que antes
   la nube tenía que contestarle a cualquiera. Ahora solo le contesta al
   personal y al portero.
2. **Manda los avisos** que hacen sonar el celular guardado de la parrilla y
   el de la cocina cuando entra un pedido.

**Lo del local no pasa por aquí.** La comanda, la parrilla, la cocina y el
panel van directo a la nube con su cuenta. Si el portero se cae, o alguien le
gasta las visitas del día, los comensales ven la carta sin los agotados y
piden al mesero. Los pedidos del local siguen igual; lo que se pierde
mientras tanto son los avisos a los celulares guardados.

## Los archivos

| | |
|---|---|
| `portero.mjs` | el programa |
| `sobre.mjs` | cifrar y firmar un aviso |
| `wrangler.json` | cómo se llama y con qué nube habla. Nada secreto |
| `montar.js` | subirlo y conectarlo |

## Montarlo

Hace falta una cuenta de Cloudflare y `node`.

```bash
npx wrangler login                # abre el navegador: hay que tocar "Allow"
node portero/montar.js            # lo sube y abre el Bloc de notas con una cuenta
```

Esa cuenta se crea **a mano** en Firebase (*Authentication → Usuarios →
Agregar usuario*), copiando el correo y la contraseña del Bloc de notas. Es
solo del portero: no es de ninguna persona ni reemplaza a las del local.

```bash
node portero/montar.js --poner    # comprueba que entra y lo conecta
```

Y para que empiece a usarse, **en este orden**:

1. publicar la página;
2. publicar `firebase-rules.json` en la consola de Firebase, con el local
   cerrado.

Al revés no: con las reglas nuevas y la página vieja, los comensales no
podrían ver los agotados ni pedir. Entre un paso y el otro todo funciona,
menos los avisos.

**Si después se cambia algo del portero**, se sube con `npx wrangler deploy` dentro
de `portero/`: conserva las claves. `montar.js` es solo para la primera vez, porque
crea otra cuenta.

## Las claves

Están en Cloudflare, en el Worker `portero` (*Settings → Variables and
Secrets*), y en ningún otro sitio:

| | |
|---|---|
| `NUBE_CORREO`, `NUBE_CLAVE` | la cuenta con la que entra a Firebase |
| `PUSH_PRIVADA` | con ella se firman los avisos |

Si alguna se escapa, `node portero/montar.js` pone otras (`--avisos-nuevos`
para la de los avisos). Con la cuenta del portero no se puede tocar nada del
local: puede lo mismo que antes podía cualquiera —ver la carta, mandar un
pedido dentro del horario— y ver a qué celulares se avisa.

## Mirar si está bien

Abrir en el navegador la dirección del portero con `/salud` al final:

```json
{ "nube": true, "uid": "…", "avisos": true }
```

`nube: false` es que Firebase no lo deja entrar: la cuenta no existe o la
contraseña no es esa.

## Los límites

- **100.000 visitas al día.** Un salón lleno toda la noche gasta unas 20.000.
  Si se acaban, vuelve solo a las 7 de la noche, hora de Ecuador.
- Desde una misma dirección: 900 lecturas y 120 envíos por minuto, y 40
  primeros pedidos cada diez minutos. Son altos porque con el wifi del local
  todos los comensales salen con la misma dirección.
- La carta que da tiene quince segundos como mucho.
