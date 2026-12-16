# Reseñas de productos y servicios

Las reseñas pertenecen a una oferta del catálogo, no a la reputación general del vendedor. Una cuenta personal puede publicar una reseña por oferta, con una calificación de 0.5 a 5 estrellas en incrementos de media estrella y un comentario opcional. No se exige una compra completada; el vendedor no puede reseñar su propia oferta. Cada persona solo puede editar o eliminar su reseña.

Las reseñas de quien tiene un pedido **COMPLETADO** de ese producto se muestran con la marca **Compra verificada** (`verifiedPurchase` en la respuesta; se calcula desde `orders`, sin columna extra). En "Pedidos", cada compra completada tiene el botón **Calificar compra**, que abre el producto con el formulario de reseña (`/marketplace?productId=...&review=1`).

## API autenticada

- `GET /api/v1/marketplace/products/:id/reviews`: devuelve las reseñas, el promedio, el total y la reseña propia de la cuenta autenticada, si existe.
- `POST /api/v1/marketplace/products/:id/reviews`: crea la reseña con `{ rating, comment? }`.
- `PATCH /api/v1/marketplace/products/:id/reviews/me`: edita la reseña de la cuenta autenticada.
- `DELETE /api/v1/marketplace/products/:id/reviews/me`: elimina únicamente la reseña propia.

La clave única por producto y usuario evita duplicar reseñas. Si se elimina la oferta, sus reseñas también se eliminan en cascada. El formulario del catálogo limita el comentario a 2000 caracteres.

Los formularios de oferta y los filtros del catálogo usan los 43 distritos de Lima Metropolitana; el API valida que la ubicación pertenezca a esa lista.
