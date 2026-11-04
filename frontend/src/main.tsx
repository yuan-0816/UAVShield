import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ConfigProvider } from "antd";
import zhTW from "antd/locale/zh_TW";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";

import { App } from "./App";
import "./i18n";
import "./styles.css";
import { theme } from "./theme";

const queryClient = new QueryClient();

const container = document.getElementById("root");
if (container === null) {
  throw new Error("Root element is missing.");
}

createRoot(container).render(
  <StrictMode>
    <ConfigProvider theme={theme} locale={zhTW}>
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <App />
        </BrowserRouter>
      </QueryClientProvider>
    </ConfigProvider>
  </StrictMode>,
);
