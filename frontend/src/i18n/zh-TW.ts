export const zhTW = {
  translation: {
    app: {
      name: "UAVShield",
      backToHome: "回首頁",
    },
    home: {
      title: "系統首頁",
      entriesLabel: "主要功能",
      entries: {
        createProject: "建立專案",
        openProject: "開啟專案",
        standards: "檢測規範管理",
        projectInformation: "專案資訊設定",
      },
      service: {
        label: "本機後端",
        checking: "檢查中",
        online: "正常",
        offline: "無法連線",
      },
    },
    workspace: {
      createProject: "建立專案",
      openProject: "開啟專案",
      standards: "檢測規範管理",
      projectInformation: "專案資訊設定",
    },
    errors: {
      notFound: "找不到資源",
      frontendNotBuilt: "前端尚未建置",
      http: "請求失敗（{{status}}）",
      unreachable: "無法連線本機後端",
    },
  },
} as const;
