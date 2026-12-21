FROM node:24-alpine
WORKDIR /app
COPY package.json server.js gemini.js parser.js privacy.js pdf.js index.html styles.css app.js README.md ./
ENV NODE_ENV=production
ENV PORT=8080
EXPOSE 8080
USER node
CMD ["node", "server.js"]
