// Customer CAD downloads from 6_Document/Robot_CAD.
// Keep DWG/DXF/STEP downloads and product variants in sync; omit renderer-only OBJ/MTL files.
window.InoRobotDocumentCadData = [
    {
        group: "6axis",
        model: "IR-R10-110",
        folder: "6-axis/IR-R10-110",
        files: ["IR-R10-110S-INT_2D.dwg", "IR-R10-110S-INT_3D.stp"]
    },
    {
        group: "6axis",
        model: "IR-R10-140",
        folder: "6-axis/IR-R10-140",
        files: ["IR-R10-140S-INT_2D.dwg", "IR-R10-140S-INT_3D.stp"]
    },
    {
        group: "6axis",
        model: "IR-R10H-120",
        folder: "6-axis/IR-R10H-120",
        files: ["IR-R10H-120S-INT_2D.dwg", "IR-R10H-120S-INT_3D.stp"]
    },
    {
        group: "6axis",
        model: "IR-R11-90S",
        folder: "6-axis/IR-R11-90S",
        files: ["IR-R11-90S-INT_2D.dwg", "IR-R11-90S-INT_3D.stp"]
    },
    {
        group: "6axis",
        model: "IR-R15H-145",
        folder: "6-axis/IR-R15H-145",
        files: ["IR-R15H-145S-INT_2D_CN.dwg", "IR-R15H-145S-INT_3D.stp"]
    },
    {
        group: "6axis",
        model: "IR-R16-210",
        folder: "6-axis/IR-R16-210",
        files: ["IR-R16-210S-INT_2D.dwg", "IR-R16-210S-INT_3D.stp"]
    },
    {
        group: "6axis",
        model: "IR-R20H-120",
        folder: "6-axis/IR-R20H-120",
        files: ["IR-R20H-120S-INT_2D_CN.dwg", "IR-R20H-120S-INT_3D.stp"]
    },
    {
        group: "6axis",
        model: "IR-R25-178",
        folder: "6-axis/IR-R25-178",
        files: ["IR-R25-178S-INT_2D_CN.dwg", "IR-R25-178S-INT_3D.stp"]
    },
    {
        group: "6axis",
        model: "IR-R4-56",
        folder: "6-axis/IR-R4-56",
        files: ["IR-R4-56S-INT_2D.dwg", "IR-R4-56S-INT_3D.stp"]
    },
    {
        group: "6axis",
        model: "IR-R4H-54",
        folder: "6-axis/IR-R4H-54",
        files: ["IR-R4H-54S-INT_2D.dwg", "IR-R4H-54S-INT_3D.stp"]
    },
    {
        group: "6axis",
        model: "IR-R7H-70",
        folder: "6-axis/IR-R7H-70",
        files: ["IR-R7H-70S-INT_2D.dwg", "IR-R7H-70S-INT_3D.stp"]
    },
    {
        group: "6axis",
        model: "IR-R7H-90",
        folder: "6-axis/IR-R7H-90",
        files: ["IR-R7H-90S-INT_2D.dwg", "IR-R7H-90S-INT_3D.stp"]
    },
    {
        group: "scara",
        model: "IR-S4-40Z15S-INT",
        fit: "standard", payload: 4, reach: 400,
        folder: "SCARA/IR-S4-40",
        files: ["IR-S4-40Z15S-INT_2D.dwg", "IR-S4-40Z15S-INT_3D.stp"]
    },
    {
        group: "scara",
        model: "IR-S4-40Z12C-INT",
        fit: "clean", payload: 4, reach: 400,
        folder: "SCARA/IR-S4-40",
        date: "2026-12-03",
        files: [{ name: "IR-S4-40Z12C3-WX_2D_EN.dwg", folder: "SCARA/IR-S4-40" }, "IR-S4-40Z12C-INT_3D.stp"]
    },
    {
        group: "scara",
        model: "IR-S7-50Z20S-INT",
        fit: "standard", payload: 7, reach: 500,
        folder: "SCARA/IR-S7-50",
        files: ["IR-S7-50Z20S-INT_2D.dwg", "IR-S7-50Z20S-INT_3D.stp"]
    },
    {
        group: "scara",
        model: "IR-S7-50Z17C-INT",
        fit: "clean", payload: 7, reach: 500,
        folder: "SCARA/IR-S7-50",
        date: "2026-12-03",
        files: [{ name: "IR-S7-xxZ17C3-WX_2D_EN.dwg", folder: "SCARA/IR-S7-Clean" }, "IR-S7-50Z17C-INT_3D.stp"]
    },
    {
        group: "scara",
        model: "IR-S7-60Z20S-INT",
        fit: "standard", payload: 7, reach: 600,
        folder: "SCARA/IR-S7-60",
        files: ["IR-S7-60Z20S-INT_2D.dwg", "IR-S7-60Z20S-INT_3D.stp"]
    },
    {
        group: "scara",
        model: "IR-S7-60Z17C-INT",
        fit: "clean", payload: 7, reach: 600,
        folder: "SCARA/IR-S7-60",
        date: "2026-12-03",
        files: [{ name: "IR-S7-xxZ17C3-WX_2D_EN.dwg", folder: "SCARA/IR-S7-Clean" }, "IR-S7-60Z17C-INT_3D.stp"]
    },
    {
        group: "scara",
        model: "IR-S7-70Z20S-INT",
        fit: "standard", payload: 7, reach: 700,
        folder: "SCARA/IR-S7-70",
        files: ["IR-S7-70Z20S-INT_2D.dwg", "IR-S7-70Z20S-INT_3D.stp"]
    },
    {
        group: "scara",
        model: "IR-S7-70Z17C-INT",
        fit: "clean", payload: 7, reach: 700,
        folder: "SCARA/IR-S7-70",
        date: "2026-12-03",
        files: [{ name: "IR-S7-xxZ17C3-WX_2D_EN.dwg", folder: "SCARA/IR-S7-Clean" }, "IR-S7-70Z17C-INT_3D.stp"]
    },
    {
        group: "scara",
        model: "IR-S10-60Z20S-INT",
        fit: "standard", payload: 10, reach: 600,
        folder: "SCARA/IR-S10-60",
        files: ["IR-S10-60Z20S-INT_2D.dwg", "IR-S10-60Z20S-INT_3D.stp"]
    },
    {
        group: "scara",
        model: "IR-S10-60Z17C-INT",
        fit: "clean", payload: 10, reach: 600,
        folder: "SCARA/IR-S10-60",
        date: "2026-12-03",
        files: [{ name: "IR-S10-xxZ17C3-WX_2D_EN.dwg", folder: "SCARA/IR-S10-Clean" }, "IR-S10-60Z17C-INT_3D.stp"]
    },
    {
        group: "scara",
        model: "IR-S10-70Z20S-INT",
        fit: "standard", payload: 10, reach: 700,
        folder: "SCARA/IR-S10-70",
        files: ["IR-S10-70Z20S-INT_2D.dwg", "IR-S10-70Z20S-INT_3D.stp"]
    },
    {
        group: "scara",
        model: "IR-S10-70Z17C-INT",
        fit: "clean", payload: 10, reach: 700,
        folder: "SCARA/IR-S10-70",
        date: "2026-12-03",
        files: [{ name: "IR-S10-xxZ17C3-WX_2D_EN.dwg", folder: "SCARA/IR-S10-Clean" }, "IR-S10-70Z17C-INT_3D.stp"]
    },
    {
        group: "scara",
        model: "IR-S10-80Z20S-INT",
        fit: "standard", payload: 10, reach: 800,
        folder: "SCARA/IR-S10-80",
        files: ["IR-S10-80Z20S-INT_2D.dwg", "IR-S10-80Z20S-INT_3D.stp"]
    },
    {
        group: "scara",
        model: "IR-S10-80Z17C-INT",
        fit: "clean", payload: 10, reach: 800,
        folder: "SCARA/IR-S10-80",
        date: "2026-12-03",
        files: [{ name: "IR-S10-xxZ17C3-WX_2D_EN.dwg", folder: "SCARA/IR-S10-Clean" }, "IR-S10-80Z17C-INT_3D.stp"]
    },
    {
        group: "scara",
        model: "IR-S25-80Z42S-INT",
        fit: "standard", payload: 25, reach: 800,
        folder: "SCARA/IR-S25-80",
        files: ["IR-S25-80Z42S_2D.dwg", "IR-S25-80Z42S_3D.stp"]
    },
    {
        group: "scara",
        model: "IR-S25-100Z42S-INT",
        fit: "standard", payload: 25, reach: 1000,
        folder: "SCARA/IR-S25-100",
        files: ["IR-S25-100Z42S_2D.dwg", "IR-S25-100Z42S_3D.stp"]
    },
    {
        group: "scara",
        model: "IR-S25-120Z42S-INT",
        fit: "standard", payload: 25, reach: 1200,
        folder: "SCARA/IR-S25-120",
        files: ["IR-S25-120Z42S-INT_2D.dwg", "IR-S25-120Z42S-INT_3D.stp"]
    },
    {
        group: "scara",
        model: "IR-S35-80Z42S-INT",
        fit: "standard", payload: 35, reach: 800,
        folder: "SCARA/IR-S35-80",
        files: ["IR-S35-80Z42S-INT_2D.dwg", "IR-S35-80Z42S-INT_3D.stp"]
    },
    {
        group: "scara",
        model: "IR-S35-100Z42S-INT",
        fit: "standard", payload: 35, reach: 1000,
        folder: "SCARA/IR-S35-100",
        files: ["IR-S35-100Z42S-INT_2D.dwg", "IR-S35-100Z42S-INT_3D.stp"]
    },
    {
        group: "scara",
        model: "IR-S35-120Z42S-INT",
        fit: "standard", payload: 35, reach: 1200,
        folder: "SCARA/IR-S35-120",
        files: ["IR-S35-120Z42S-INT_2D.dwg", "IR-S35-120Z42S-INT_3D.stp"]
    },
    {
        group: "scara",
        model: "IR-GS60-120Z40S-INT",
        fit: "standard", payload: 60, reach: 1200,
        folder: "SCARA/IR-GS60-120",
        files: ["IR-GS60-120Z40S-INT_2D.dwg", "IR-GS60-120Z40S-INT_3D.stp"]
    },
    {
        group: "scara",
        model: "IR-S60-120Z40S-INT",
        fit: "standard", payload: 60, reach: 1200,
        folder: "SCARA/IR-S60-120",
        files: ["IR-S60-120Z40S-INT_2D.dwg", "IR-S60-120Z40S-INT_3D.stp"]
    },
    {
        group: "scara",
        model: "IR-TS4-35Z15S-INT",
        fit: "ceiling", payload: 4, reach: 350,
        folder: "SCARA/IR-TS4-35",
        files: ["IR-TS4-35Z15S-INT_2D.dwg", "IR-TS4-35Z15S-INT_3D.stp"]
    },
    {
        group: "scara",
        model: "IR-TS5-55Z15S-INT",
        fit: "ceiling", payload: 5, reach: 550,
        folder: "SCARA/IR-TS5-55",
        files: ["IR-TS5-55Z15S-INT_2D.dwg", "IR-TS5-55Z15S-INT_3D.stp"]
    },
    {
        group: "controller",
        model: "IRCB501-6-axis-Highpower",
        folder: "Controller/IRCB501-6-axis-Highpower",
        files: ["IRCB501-6-axis-Highpower.dwg", "IRCB501-6-axis-Highpower.stp"]
    },
    {
        group: "controller",
        model: "IRCB501-6-axis-Highprotection",
        folder: "Controller/IRCB501-6-axis-Highprotection",
        files: ["IRCB501-6-axis-Highprotection.dwg", "IRCB501-6-axis-Highprotection.stp"]
    },
    {
        group: "controller",
        model: "IRCB501-6-axis-Standard",
        folder: "Controller/IRCB501-6-axis-Standard",
        files: ["IRCB501-6-axis-Standard.dwg", "IRCB501-6-axis-Standard.stp"]
    },
    {
        group: "controller",
        model: "IRCB501-SCARA-Highpower",
        folder: "Controller/IRCB501-SCARA-Highpower",
        files: ["IRCB501-SCARA-Highpower.dwg", "IRCB501-SCARA-Highpower.stp"]
    },
    {
        group: "controller",
        model: "IRCB501-SCARA-Standard",
        folder: "Controller/IRCB501-SCARA-Standard",
        files: ["IRCB501-SCARA-Standard.dwg", "IRCB501-SCARA-Standard.stp"]
    },
    {
        group: "controller",
        model: "SDC_Controller",
        folder: "Controller/SDC_Controller",
        files: ["IRCB501-6-aixs-Highpower_EMO.stp", "小电柜-WX_B00(整机外形图).dxf"]
    },
    {
        group: "accessory",
        model: "IR-TP-200",
        variant: "비상정지 보호 커버 없음",
        folder: "IR-TP-200",
        files: ["IR-TP-200_2D-INT.dwg", "IR-TP-200_3D-INT.stp"]
    },
    {
        group: "accessory",
        model: "IR-TP-200",
        variant: "비상정지 보호 커버 있음",
        folder: "IR-TP-200",
        files: ["IR-TP200-EMO-INT.dwg", "IR-TP200-EMO-INT.stp"]
    }
];
