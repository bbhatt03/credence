/** Vite `?raw` imports (used to load committed .jws test vectors inside workerd). */
declare module '*?raw' {
  const content: string;
  export default content;
}
