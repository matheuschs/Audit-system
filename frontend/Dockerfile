FROM nginx:1.27-alpine

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY index.html /usr/share/nginx/html/index.html
COPY src /usr/share/nginx/html/src
COPY manifest.webmanifest /usr/share/nginx/html/manifest.webmanifest
COPY service-worker.js /usr/share/nginx/html/service-worker.js
COPY icon-192.png /usr/share/nginx/html/icon-192.png
COPY icon-512.png /usr/share/nginx/html/icon-512.png
COPY icon-maskable-512.png /usr/share/nginx/html/icon-maskable-512.png
COPY favicon-32.png /usr/share/nginx/html/favicon-32.png
COPY favicon-64.png /usr/share/nginx/html/favicon-64.png
COPY favicon.svg /usr/share/nginx/html/favicon.svg

EXPOSE 80
