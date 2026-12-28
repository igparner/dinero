# Mi Dinero Claro

## Actualizar la app
Sube estos archivos a la raíz del repositorio (reemplazan a los anteriores). Los datos del teléfono se conservan.
**Si ya llenaste `config.js`, no lo vuelvas a subir**: se borraría tu configuración.

## Activar cuentas y recuperación de contraseña (Firebase, plan gratuito Spark)
1. Entra a https://console.firebase.google.com y crea un proyecto.
2. *Authentication* → *Comenzar* → activa **Correo electrónico/contraseña**.
3. *Firestore Database* → *Crear base de datos* → modo producción.
4. En *Firestore → Reglas*, pega esto y publica:

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /users/{uid} {
      allow read, write: if request.auth != null && request.auth.uid == uid;
    }
  }
}
```

5. ⚙️ *Configuración del proyecto*: copia **ID del proyecto** y **Clave de API web**.
6. En GitHub edita `config.js` (lápiz ✏️), pégalos entre las comillas y confirma.

La clave de API web puede estar a la vista: lo que protege los datos son las reglas del paso 4.

## Notas
- La recuperación es por **correo**. El teléfono queda registrado; enviar SMS requiere el plan de pago (Blaze) y no está incluido.
- La sesión dura 24 horas.
- Como dueño del proyecto puedes ver en la consola los datos de tus usuarios: avísales y no compartas el acceso.
- No subas respaldos (.json) al repositorio.
