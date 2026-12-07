// Contexto de la tienda: lo que los bloques necesitan para pintarse, sin acoplarse a Next ni al editor.
//   store      { tenant, settings, currency, showVes, rates, categories, paymentMethods, pickupPoints }  (GET /v2/public/store)
//   blockData  { [nodeId]: { products?: [...], categories?: [...] } }  datos ya traídos por el servidor para cada bloque
//   cart       { items, count, add(product, qty), ... }  — lo provee la app (storefront); en el editor es un stub
//   editor     true dentro del editor Craft.js (los enlaces no navegan, el carrito no se toca)
import { createContext, createElement, useContext } from 'react';

export const defaultStoreContext = {
  store: null,
  blockData: {},
  customBlocks: {}, // { block_key: { kind, def } } definiciones propias del comercio (ya saneadas por la API)
  urlParams: {}, // query string de la visita (para filtros {url:'param'})
  cart: { items: [], count: 0, add: () => {} },
  editor: false,
  basePath: '',
};

export const StoreContext = createContext(defaultStoreContext);
export const StoreProvider = ({ value, children }) => createElement(StoreContext.Provider, { value: { ...defaultStoreContext, ...value } }, children);
export const useStore = () => useContext(StoreContext);
