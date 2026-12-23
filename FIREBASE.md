# Activar la sincronización en vivo

Con esto, cuando el gerente marca un plato como **agotado**, desaparece del
menú de todos los celulares en segundos. Y los pedidos que hacen los comensales
le llegan al panel en vivo.

Es gratis: un restaurante de este tamaño no llega ni al 1 % del plan sin costo,
y Firebase no pide tarjeta para usarlo.

**El QR no cambia.** El sitio se sigue publicando igual en GitHub Pages.

---

## Los 5 pasos (unos 10 minutos, una sola vez)

### 1. Crear el proyecto

Entra a **console.firebase.google.com** con tu cuenta de Google y pulsa
**"Crear un proyecto"**.

- Nombre: por ejemplo `menu-carbon`
- **Desactiva Google Analytics** (no hace falta y ahorra pasos)

### 2. Crear la base de datos

En la barra lateral: **Bases de datos y almacenamiento → Realtime Database →
Crear base de datos**.

> La consola de Firebase cambia de organización cada tanto. Si no ves esa
> categoría, busca **Realtime Database** en el buscador de productos de arriba.

- Ubicación: **`us-central1`** (la más cercana a Ecuador)
- Al preguntar por las reglas, elige **"Comenzar en modo bloqueado"**

> Cuidado: tiene que ser **Realtime Database**, no *Firestore*. Son dos
> productos distintos y este menú usa el primero.

Cuando termine, arriba te muestra una dirección así:

```
https://menu-carbon-default-rtdb.firebaseio.com
```

**Cópiala**, la vas a necesitar.

### 3. Poner las reglas de seguridad

En esa misma pantalla, pestaña **Reglas**. Borra lo que haya y pega **todo**
el contenido del archivo `firebase-rules.json` que está en este proyecto.
Pulsa **Publicar**.

Esas reglas hacen que:

- Cualquiera pueda **leer** el menú y los agotados (lo necesita el comensal)
- Solo el gerente, con su cuenta, pueda **cambiarlos**. El asador también, pero
  nada más que el nombre, el precio, el agotado y cuánto hay
- Los comensales puedan **crear** pedidos pero no leer los de otros
- Nadie pueda borrar ni modificar pedidos ajenos
- **Cada cuenta del local solo pueda tocar lo suyo**: el asador su
  "Ya lo saqué", la cocina su "ENTREGADO", el mesero las comandas y los
  cobros. Y **solo el gerente pueda borrar el servicio**

Esto es seguridad de verdad: la valida el servidor de Google, no el navegador.

> **Los uid van escritos dentro de las reglas.** Tal como está el archivo
> lleva los de este local. Para otro restaurante hay que reemplazarlos —
> ver el paso 4.

> **No le metas comentarios a ese archivo.** Firebase no lo lee como un
> texto con notas: **cada clave es el nombre de una rama de la base**. Una
> línea como `"//": "explicación"` no es un comentario, es una rama que se
> llama `//`, y la consola rechaza el archivo entero con
> `Expected '{'` señalando una línea que no dice nada. Las explicaciones
> van aquí, en este archivo.

#### Qué hace cada rama

**La nube no le contesta a nadie sin cuenta.** El celular de un comensal habla con
el **portero**, un programa que corre en Cloudflare ([portero/LEEME.md](portero/LEEME.md)),
y es la cuenta del portero la que lee la carta y manda su pedido. Donde abajo dice
*el comensal*, en las reglas es esa cuenta, y solo esa.

| Rama | Quién lee | Quién escribe |
|---|---|---|
| `config`, `stock` | el local y el comensal | `config`, el gerente; `stock`, quienes toman pedidos |
| `menu/overrides`, `menu/stock` | el local y el comensal | el gerente y el asador; la proteína, los acompañantes y desactivar un plato, **solo el gerente** |
| `menu/mesas`, `menu/mesasClaves`, `menu/platos` | el local y el comensal | solo el gerente |
| `servicio/comandas` | cualquier cuenta del local | cada pantalla **solo su campo**; los platos, con las condiciones de abajo |
| `reloj/$uid` | cada cuenta, el suyo | cada cuenta, el suyo, y **solo la hora del servidor** |
| `servicio/pagos` | gerente y mesero | el mesero **agrega**, de uno en uno; borrar o cambiar, solo el gerente |
| `servicio/sesiones` | cuentas del local | el mesero y el asador, de una en una y sin borrarlas; vaciarlas, solo el gerente |
| `servicio/entrantes`, `servicio/pidiendo` | cuentas del local | quienes toman pedidos (es la bandeja de antes: el comensal ya no) |
| `servicio/tomados` | cuentas del local | solo si no existe ya (un ganador) |
| `avisos` | **el gerente y el portero** | cualquier cuenta del local, solo la suya; el portero borra la de un aparato que ya no existe |
| `pedidos` | solo el gerente | solo el gerente |
| `vistas/$n` | solo el gerente | el comensal, en un casillero del 0 al 9999 libre o de hace más de una semana |
| `cupos/$n` | nadie | el comensal, **solo** junto con su primer pedido, en un puesto del 0 al 99 libre o de hace más de diez minutos |
| `pedidosqr/$codigo` | quien tenga el código | el comensal **crea** y puede **retirar el suyo** mientras espera; el personal acepta o rechaza **una vez** y, al aceptar, apunta la cuenta |
| `pases/$llave` | quienes toman pedidos y el portero, una por una (nadie las lista) | el comensal, **solo** junto con un pedido nuevo suyo, y una vez |
| `servicio/clientes` | quienes toman pedidos (cada mesa suelta, quien tenga su llave) | el comensal con su **llave**: un pedido esperando a la vez y una llamada por minuto; el personal marca "ya voy" |
| `domicilio/enlaces` | el gerente (cada enlace suelto, quien tenga su código) | el gerente; el cliente solo **suma uno** al cupo |
| `domicilio/notas` | solo el gerente | solo el gerente |
| `domicilio/pedidos` | el personal (cada pedido suelto, quien tenga su código) | el cliente solo **crea**, si el enlace lo permite; el personal acepta o rechaza **una vez** |

**Corregir los platos de una tanda ya enviada.** Aquí es donde de verdad se
impide cambiar la proteína cuando el asador ya la tiene. Da igual lo que enseñe la
pantalla, o que alguien escriba por fuera de ella:

- La tanda tiene que seguir en pie: ni entregada, ni anulada, ni sacada.
- Todo cambio trae en el **mismo envío** su registro en `ediciones`: la hora del
  servidor, quién fue y qué cambió. Sin registro no entra. De ahí sale la etiqueta
  EDITADO, y por eso no se pierde al recargar.
- Para cambiar **los platos**, además, una de dos: que no hayan pasado los 3 minutos
  desde que la nube la recibió (`enviado`), o que tenga por delante las 4 tandas
  protegidas.
- Los acompañantes (`sin`, `cambio`, `menestra`) solo piden lo primero y el registro.
- Las bebidas, las porciones y la tarrina se cambian hasta que se paga. Se reconocen
  por la primera letra de su identificador.

Las reglas no saben contar una lista, así que la posición se **prueba**: el celular
dice en `delante` cuáles son las cuatro que lleva por delante, y la nube revisa, en
el instante de guardar, que las cuatro existan, sean de la parrilla, sigan sin
salir y hayan llegado antes. Si justo se entregó una, la prueba ya no vale y el
cambio se rechaza.

**`recibida`: "ya la tengo".** Dentro de cada tanda, la parrilla y la cocina
apuntan a qué hora les apareció en la pantalla, y así el mesero se entera de la
que nadie vio. Cada una escribe **solo la suya**, con la hora del servidor, y ni el
gerente puede contestar por ellas: si pudiera, abrir la parrilla desde la casa
haría creer al mesero que el parrillero ya lo vio. Mientras estas reglas no estén
publicadas todo lo demás funciona igual; solo faltan los "✓ parrilla ✓ cocina" y
el aviso de que nadie lo ha visto.

`reloj/$uid` es donde cada celular pregunta la hora: escribe "la hora del servidor"
y lee lo que quedó. Así la cuenta atrás es la misma en todos aunque un teléfono
esté adelantado.

> **Los 3 minutos y las 4 tandas** se escriben en `js/menu-data.js`
> (`minutosCambioTotal` y `colaProtegida`) y en ningún otro sitio. Después de
> cambiarlos, `node scripts/poner-limites.js` los pone en estas reglas, y hay que
> **volver a publicarlas**. Mientras no se haga, la pantalla dirá una cosa y la nube
> hará otra.

**Las mesas y los platos del panel.** `menu/mesas` lleva el nombre de cada una y si
está activa; `menu/mesasClaves` es la lista que no deja repetir el nombre, ni aunque
dos celulares creen la misma mesa a la vez. `menu/platos` son los platos creados
desde el panel: el precio tiene que ser mayor que 0. Ninguna de las dos se puede
borrar, solo desactivar.

**No hay que preparar ni pasar nada a mano.** Esas ramas se crean solas la primera
vez que hacen falta: hasta que el gerente toque una mesa, son las de siempre. Los
pedidos que ya estaban abiertos se siguen pudiendo cobrar, entregar y anular.

**El pedido con QR** (`pedidosqr`) se guarda bajo un código al azar. Nadie
puede listarlos: solo se lee el que se tiene. Las reglas exigen que lo cree
alguien que no lo pisa (solo si no existe), con la hora del servidor y dentro
del horario. Aceptarlo o rechazarlo lo hace el mesero, el asador o el gerente,
**solo mientras siga pendiente** —el segundo que lo intenta rebota— y aceptar
caduca a la media hora.

Los platos del pedido pueden traer lo que el comensal eligió: `sin`, `cambio`,
`termino`, `elegidas` (las carnes del mixto), `menestra` y `llevar`. Las reglas
solo miden: listas de seis como mucho, textos cortos, "para llevar" sí o no, y
nada fuera de esa lista. Qué significa cada cosa lo vuelve a mirar el celular
del mesero contra la carta antes de mandarlo a la cocina.

**La llave del celular.** Con su primer pedido, el celular del comensal apunta
en la misma escritura una llave propia, `pases/<llave>` = `{ codigo }`: 128
bits al azar que **no son el código del QR** y no salen nunca en pantalla. El
QR se enseña y lo puede escanear cualquiera que esté cerca; si sirviera de
pase, el de la mesa de al lado podría pedir y llamar a nombre de otra mesa.
Las reglas solo dejan crear la llave junto con un pedido **nuevo** y sin pase:
nadie la cuelga de un pedido ajeno.

Al aceptar ese pedido, el mesero apunta en él la cuenta (`sesion`), la mesa
(`mesaFinal`), lo cobrado (`total`) y lo que no había (`fuera`). Desde ahí la
llave abre: se puede pedir más sin escanear y llamar al mesero o pedir la
cuenta (`servicio/clientes/<llave>`). Las reglas lo dejan **solo** si su pedido
está aceptado, es de las últimas seis horas y **su cuenta sigue abierta**:
cobrada la mesa, ese celular ya no pide ni llama, ni desde su casa. Además, un
pedido esperando por celular a la vez y siempre con su aviso al mesero (no se
le puede llenar la pantalla, ni pedir por detrás), una llamada por minuto, y la
hora de pedir de siempre. El pedido de más sigue sin ir a la cocina hasta que
el mesero lo acepta.

El comensal puede pasar **su** pedido de *pendiente* a *cancelado* —para
cambiarlo antes de que lo escaneen—, y nada más: ni aceptarlo, ni rechazarlo,
ni tocar uno ya aceptado.

**A domicilio**, las reglas comprueban en cada pedido que el enlace exista, esté
activo y no haya vencido; que el cupo suba **de uno en uno** en la misma
escritura que el pedido y no pase del límite; y que entre un pedido y otro del
mismo enlace pasen 20 segundos. La bandeja de antes (`servicio/entrantes`) ya
solo la escribe el personal.

> **Publica estas reglas ANTES de subir el código nuevo, con el local cerrado.** Con
> el código nuevo y las reglas viejas, los pedidos salen pero no se guarda ninguna
> corrección de platos. Y al revés pasa lo mismo en el celular que se quedó con la
> página vieja: manda pedidos, y lo que corrija la nube lo rechaza. Recarga las
> pantallas después de subir.
>
> `node scripts/probar.js` ejecuta este mismo archivo de reglas con
> `scripts/reglas.js` —quién puede escribir qué, con la hora y la cuenta de
> cada uno— así que una regla que deja pasar lo que no debe, o que rechaza un
> pedido bueno, aparece ahí antes de publicarla.

> **Para probarlas sin tocar nada**, la consola tiene un simulador: pestaña
> **Reglas → Área de pruebas de reglas**. Por ejemplo, simular un **set** en
> `/servicio/entrantes/prueba` **sin autenticar** tiene que salir **denegado**.

`avisos` es donde cada celular queda apuntado para recibir los avisos que
suenan con la aplicación cerrada. **Solo la leen el gerente y el portero**,
porque leerla es saber a qué aparatos se puede hacer sonar, y el portero es
quien los manda.

Escribir sí puede cualquier cuenta del local, pero solo la suya: el nombre
del sitio donde se apunta sale de la propia dirección del buzón, que solo
conoce ese aparato. Y como es el **único sitio donde escribe alguien que no
es el gerente**, no entra ni un campo que no esté en la lista.

### 4. Crear las cuentas del local

Barra lateral: **Seguridad → Authentication → Comenzar**.

- En **Sign-in method**, activa **Correo electrónico/contraseña**
- En la pestaña **Users**, pulsa **Agregar usuario**

Crea **una cuenta por celular**, no una compartida. Así, si alguien se va del
local, se le borra la suya y nadie más tiene que cambiar de clave:

| Celular | Correo de ejemplo | Manda en | Puede mirar |
|---|---|---|---|
| El tuyo | `gerente@carbon.local` | todo | — |
| El del mesero | `mesa@carbon.local` | `comanda.html` | parrilla y cocina |
| El del asador | `parrilla@carbon.local` | `parrilla.html` | cocina |
| El de la cocina | `cocina@carbon.local` | `cocina.html` | parrilla |

**Usa correos terminados en `.local`, o uno que sea tuyo. Nunca uno inventado de
Gmail.** `unrestaurante@gmail.com` parece inventado, pero puede ser de alguien. Firebase tiene
"olvidé mi clave" para cualquiera que sepa el correo, y le manda el enlace para
cambiarla **al dueño de ese correo**: con eso entra al local y te deja fuera. A un
correo `.local` no le llega nada a nadie.

Las claves **no van en el código**: Firebase las guarda cifradas. Que sean largas
—cuatro palabras seguidas valen más que ocho letras raras— y una distinta por cuenta.

#### Decirle al sistema quién es quién

Las cuatro cuentas son válidas para Firebase. Lo que las distingue es su
**User UID**, y hay que escribirlo en dos sitios.

1. En **Authentication → Users**, copia el **User UID** de cada una
   (usa el icono de copiar: seleccionar con el mouse corta el texto)

2. En `js/menu-data.js`, lista `EQUIPO` — esto ordena las pantallas:

   ```js
   const EQUIPO = {
       'uid-del-gerente': 'gerente',
       'uid-del-mesero':  'mesero',
       'uid-de-cocina':   'cocina',
       'uid-del-asador':  'parrilla'
   };
   ```

   Además, en el mismo archivo, pon el uid del dueño en `gerenteUid`.

3. En `firebase-rules.json`, reemplaza los uid que ya vienen escritos por
   los de este local. Es un buscar-y-reemplazar por cada uno.

4. Vuelve a publicar las reglas.

**Los dos archivos tienen que decir lo mismo.** El primero decide qué
pantalla abre cada quien; el segundo es el que de verdad lo impide,
porque lo revisa el servidor de Google contra el token firmado.

Desde ese momento:

- el personal toma pedidos y marca entregados, pero **no** puede cambiar
  el menú ni ver la venta del día
- la cocina y la parrilla **no** entran a la comanda
- **solo el gerente** puede vaciar el servicio

> **Si dejas `EQUIPO` vacío**, cualquier cuenta del local puede todo,
> como funcionaba antes. Así un local que todavía no repartió las cuentas
> no se queda con el personal afuera.

Que los uid queden a la vista en el repositorio no es un descuido: **un
uid no es una clave y no sirve para entrar**. Es solo un nombre.

> **"Tener cuenta" no es "ser del local".** Con la `apiKey` (que es pública,
> va en el código) **cualquiera puede crearse una cuenta** en tu proyecto.
> Por eso ninguna regla dice solo `auth != null`: siempre va con la lista
> de uid. Si agregas una cuenta nueva, súmala en **todas** esas listas.
> Y apaga el registro: **Authentication → Configuración → Acciones del
> usuario → desmarcar "Habilitar creación (registro)"**.

**Y una más, que no es de nadie: la del portero.** Se crea igual, con *Agregar
usuario*, pero el correo y la contraseña los inventa `node portero/montar.js` y
se copian del Bloc de notas que abre. No va en `EQUIPO`: no abre ninguna pantalla.

### 5. Copiar la configuración al menú

En **Configuración** (arriba en la barra lateral, bajo "Descripción general
del proyecto"), baja hasta **Tus apps** y pulsa el icono **`</>`** (Web). Ponle cualquier nombre y
registra la app.

Te va a mostrar un bloque con `apiKey`, `databaseURL` y más cosas.
**Solo hacen falta dos.** Ábrelas en `js/menu-data.js`:

```js
const FIREBASE = {
    apiKey:      'AIzaSy...............',
    databaseURL: 'https://menu-carbon-default-rtdb.firebaseio.com'
};
```

Y publica:

```bash
python scripts/version.py
git add -A
git commit -m "Activar sincronización en vivo"
git push
```

---

## Cómo comprobar que quedó funcionando

1. Abre el **panel** en tu celular y entra con el correo y la clave
2. Arriba, bajo la fecha, debe aparecer **"En vivo"** con un punto verde
3. Abre el **menú** en otro celular (o en una pestaña de incógnito)
4. En el panel, marca la **Costilla** como agotada
5. En el otro celular, **sin recargar**, la Costilla debe tacharse sola

Si eso pasa, está listo.

---

## Preguntas que te van a hacer

**¿Y si se cae el internet del local?**
El menú sigue funcionando: muestra los platos y deja pedir, porque todo está
guardado en el celular. Solo deja de actualizarse en vivo hasta que vuelva la
señal, y se reconecta solo.

En las pantallas de servicio (comanda, parrilla, cocina) pasa lo mismo pero con
un aviso: puedes seguir tomando pedidos, se guardan en tu celular y se mandan
solos cuando vuelve la señal. Mientras tanto, arriba a la derecha aparece en
rojo **"N sin enviar"** y el aviso al mandar una comanda dice *"anotado — SIN
RED, la cocina todavía no lo ve"*, para que sepas que tienes que ir a decirlo
a mano. Si pasan 8 segundos sale además un cartel que suena y no se quita solo.
Si el rojo no se apaga, saca el cuaderno.

**¿Cuánto cuesta?**
Nada en este volumen. El plan gratuito de Firebase da 1 GB de almacenamiento y
10 GB de descarga al mes. Un pedido pesa medio kilobyte.

Ojo con lo que pasa si se llega al tope: la base de datos **se apaga hasta el mes
siguiente**. En la consola, *Realtime Database → Uso*, se ve cuánto va. Si un día sube
de golpe sin que haya más clientes, algo raro pasa: avisa.

**¿Y si no configuro Firebase?**
El menú funciona igual que siempre. Los agotados y los pedidos se quedan en
cada dispositivo, como antes. No se rompe nada.

---

## Para el siguiente restaurante

Cada cliente necesita **su propio proyecto de Firebase**, si no compartirían el
mismo menú y los mismos pedidos. Son los mismos 5 pasos y las mismas reglas.

La clave del panel de cada dueño se crea en el paso 4, desde la consola de
Firebase. Ya no hace falta `scripts/generar-clave.js`: ese script solo se usa
cuando **no** hay Firebase configurado.
