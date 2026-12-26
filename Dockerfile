FROM node:24-alpine
WORKDIR /app
COPY --chown=node:node package.json server.js gemini.js parser.js privacy.js pdf.js office.js i18n.js index.html faq.html styles.css app.js README.md ./
RUN chown -R node:node /app
ENV NODE_ENV=production
ENV PORT=8080
EXPOSE 8080
USER node
CMD ["node", "server.js"]
