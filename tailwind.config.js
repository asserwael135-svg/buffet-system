/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    './index.html',
    './home.html',
    './js/**/*.js',
    './docs/**/*.html',
    './docs/js/**/*.js'
  ],
  theme: {
    extend: {
      fontFamily: {
        cairo: ['Cairo', 'sans-serif']
      }
    }
  },
  plugins: []
};
