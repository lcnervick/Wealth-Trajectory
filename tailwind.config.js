/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: '#0f172a',
        fog: '#e2e8f0',
        frost: '#f8fafc',
      },
    },
  },
  plugins: [],
};
