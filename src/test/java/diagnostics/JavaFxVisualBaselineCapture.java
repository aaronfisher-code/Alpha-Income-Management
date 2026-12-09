package diagnostics;

import components.ActionableFilterComboBox;
import components.CurvedFittedAreaChart;
import components.MonthAxis;
import components.WeekdayAxis;
import components.layouts.BootstrapColumn;
import components.layouts.BootstrapPane;
import components.layouts.BootstrapRow;
import components.layouts.Breakpoint;
import eu.hansolo.medusa.Gauge;
import io.github.palexdev.materialfx.controls.MFXButton;
import io.github.palexdev.materialfx.controls.MFXFilterComboBox;
import io.github.palexdev.materialfx.controls.MFXScrollPane;
import io.github.palexdev.materialfx.controls.MFXTableColumn;
import io.github.palexdev.materialfx.controls.MFXTableView;
import io.github.palexdev.materialfx.controls.MFXTextField;
import io.github.palexdev.materialfx.controls.cell.MFXTableRowCell;
import io.github.palexdev.materialfx.enums.FloatMode;
import javafx.application.Platform;
import javafx.embed.swing.SwingFXUtils;
import javafx.fxml.FXMLLoader;
import javafx.geometry.Insets;
import javafx.scene.Node;
import javafx.scene.Parent;
import javafx.scene.Scene;
import javafx.scene.chart.LineChart;
import javafx.scene.chart.NumberAxis;
import javafx.scene.chart.XYChart;
import javafx.scene.control.Button;
import javafx.scene.control.ContentDisplay;
import javafx.scene.control.Label;
import javafx.scene.control.TableView;
import javafx.scene.effect.BlurType;
import javafx.scene.effect.DropShadow;
import javafx.scene.image.WritableImage;
import javafx.scene.layout.BorderPane;
import javafx.scene.layout.GridPane;
import javafx.scene.layout.HBox;
import javafx.scene.layout.Pane;
import javafx.scene.layout.Region;
import javafx.scene.layout.StackPane;
import javafx.scene.layout.VBox;
import javafx.scene.paint.Color;
import javafx.scene.shape.SVGPath;
import javafx.scene.text.Font;
import models.AccountPayment;
import models.AccountPaymentContactDataPoint;
import models.DocumentAiModels;
import models.EODDataPoint;
import models.Invoice;
import models.InvoiceReconciliation;
import models.LeaveRequest;
import models.MonthlySummaryDataPoint;
import models.Store;
import models.User;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import utils.FxTestSupport;

import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.util.Comparator;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;

/**
 * Deterministic visual baseline renderer for the actual JavaFX UI.
 * Run via: mvn test -Dtest=JavaFxVisualBaselineCapture -DcaptureBaseline=true
 */
public class JavaFxVisualBaselineCapture {

    private static final int DESKTOP_W = 1440;
    private static final int DESKTOP_H = 900;
    private static Path outputDir;

    @BeforeAll
    static void initFx() throws Exception {
        Assumptions.assumeTrue(
                Boolean.parseBoolean(System.getProperty("captureBaseline", "false")),
                "Set -DcaptureBaseline=true to render JavaFX baseline screenshots"
        );
        FxTestSupport.start();
        outputDir = Path.of(System.getProperty("baselineOutDir", "web/visual-baseline/javafx"));
        Files.createDirectories(outputDir);
        onFx(() -> {
            loadFonts();
            return null;
        });
    }

    @Test
    void captureAllScreensAndComponents() throws Exception {
        // 1. Login screen
        captureFxml("01-login.png", "/views/FXML/LogIn.fxml", DESKTOP_W, DESKTOP_H, root -> {
            // Leave realistic default Login state
        });

        // 2. Main shell collapsed + Target Graphs populated
        captureInMainShell("02-target-graphs.png", "/views/FXML/TargetGraphsPage.fxml", "targetGraphButton", false, page -> {
            populateTargetGraphs(page);
        });

        // 3. Main shell expanded sidebar
        captureInMainShell("03-sidebar-expanded.png", "/views/FXML/TargetGraphsPage.fxml", "targetGraphButton", true, page -> {
            populateTargetGraphs(page);
        });

        // 4. EOD Data Entry (table populated)
        captureInMainShell("04-eod-data-entry.png", "/views/FXML/EODDataEntryPage.fxml", "eodDataEntryButton", false, page -> {
            setMonthField(page, "December 2026");
            hideSpinners(page);
        });

        // 5. EOD Data Entry with slide-over drawer open
        captureInMainShell("05-eod-drawer.png", "/views/FXML/EODDataEntryPage.fxml", "eodDataEntryButton", false, page -> {
            setMonthField(page, "December 2026");
            hideSpinners(page);
            openDrawer(page, "editDayPopover");
        });

        // 6. Account Payments
        captureInMainShell("06-account-payments.png", "/views/FXML/AccountPaymentsPage.fxml", "accountPaymentsButton", false, page -> {
            setMonthField(page, "December 2026");
            hideSpinners(page);
        });

        // 7. Account Payments drawer with ActionableFilterComboBox
        captureInMainShell("07-account-payments-drawer.png", "/views/FXML/AccountPaymentsPage.fxml", "accountPaymentsButton", false, page -> {
            setMonthField(page, "December 2026");
            hideSpinners(page);
            openDrawer(page, "addPaymentPopover");
        });

        // 8. Staff Roster with RosterDayCards and ShiftCards
        captureInMainShell("08-roster.png", "/views/FXML/RosterPage.fxml", "rosterButton", false, page -> {
            hideSpinners(page);
            populateRoster(page);
        });

        // 9. Leave Management
        captureInMainShell("09-leave-management.png", "/views/FXML/LeaveManagementPage.fxml", "rosterButton", false, page -> {
            setMonthField(page, "December 2026");
            hideSpinners(page);
        });

        // 10. Manage Employees (AccountEdit)
        captureInMainShell("10-manage-employees.png", "/views/FXML/AccountEdit.fxml", "accountsButton", false, page -> {
            hideSpinners(page);
        });

        // 11. Invoice Tracking
        captureInMainShell("11-invoice-tracking.png", "/views/FXML/InvoiceEntry.fxml", "invoiceTrackingButton", false, page -> {
            setMonthField(page, "December 2026");
            hideSpinners(page);
        });

        // 12. AI Invoice Scan modal
        captureFxml("12-ai-invoice-scan.png", "/views/FXML/AiInvoiceScan.fxml", 1280, 780, root -> {
            hideSpinners(root);
        });

        // 13. BAS Checker
        captureInMainShell("13-bas-checker.png", "/views/FXML/BASCheckerPage.fxml", "basCheckerButton", false, page -> {
            setMonthField(page, "December 2026");
            hideSpinners(page);
        });

        // 14. Budget and Expenses
        captureInMainShell("14-budget-expenses.png", "/views/FXML/BudgetAndExpensesPage.fxml", "budgetExpensesButton", false, page -> {
            setMonthField(page, "December 2026");
            hideSpinners(page);
        });

        // 15. Monthly Summary
        captureInMainShell("15-monthly-summary.png", "/views/FXML/MonthlySummary.fxml", "monthlySummaryButton", false, page -> {
            setMonthField(page, "December 2026");
            hideSpinners(page);
        });

        // 16. Settings
        captureInMainShell("16-settings.png", "/views/FXML/SettingsPage.fxml", "settingsButton", false, page -> {
            hideSpinners(page);
        });

        // 17. Isolated custom components & popovers
        captureFxml("comp-month-picker.png", "/views/FXML/MonthYearSelectorContent.fxml", 260, 240, root -> {});
        captureFxml("comp-time-picker.png", "/views/FXML/TimePickerContent.fxml", 190, 100, root -> {});
        captureFxml("comp-user-menu.png", "/views/FXML/UserMenuContent.fxml", 220, 64, root -> {});
        captureFxml("comp-export-tool.png", "/views/FXML/ExportTool.fxml", 420, 320, root -> {});
        captureFxml("comp-shift-card.png", "/views/FXML/ShiftCard.fxml", 230, 125, root -> {
            Label icon = (Label) root.lookup("#employeeIcon");
            if (icon != null) {
                icon.setText("L");
                icon.setStyle("-fx-background-color: #37474F; -fx-background-radius: 50;");
                icon.setTextFill(Color.WHITE);
            }
            Label name = (Label) root.lookup("#employeeName");
            if (name != null) name.setText("Local A.");
            Label role = (Label) root.lookup("#employeeRole");
            if (role != null) role.setText("Pharmacist");
        });
        captureFxml("comp-gauge-tile.png", "/views/FXML/GaugeTile.fxml", 320, 340, root -> {
            populateGaugeTile(root, 4.38, 5.0);
        });
        captureFxml("comp-graph-tile.png", "/views/FXML/GraphTile.fxml", 560, 360, root -> {
            populateGraphTile(root, "Number of Scripts", "Script #", true);
        });
    }

    private interface NodeCustomizer {
        void apply(Parent root) throws Exception;
    }

    private void captureFxml(String fileName, String fxmlPath, int width, int height, NodeCustomizer customizer) throws Exception {
        onFx(() -> {
            FXMLLoader loader = new FXMLLoader(getClass().getResource(fxmlPath));
            Parent root = loader.load();
            if (customizer != null) {
                customizer.apply(root);
            }
            renderAndSave(root, width, height, outputDir.resolve(fileName));
            return null;
        });
    }

    private void captureInMainShell(String fileName, String pageFxml, String activeButtonId, boolean expandSidebar, NodeCustomizer pageCustomizer) throws Exception {
        onFx(() -> {
            FXMLLoader shellLoader = new FXMLLoader(getClass().getResource("/views/FXML/MainMenu.fxml"));
            StackPane shell = shellLoader.load();

            // Populate shell chrome identically to MainMenuController.fill()
            Label userNameLabel = (Label) shell.lookup("#userNameLabel");
            if (userNameLabel != null) userNameLabel.setText("Local Admin");
            Label userLabel = (Label) shell.lookup("#userLabel");
            if (userLabel != null) {
                userLabel.setText("L");
                userLabel.setStyle("-fx-background-color: #37474F;");
                userLabel.setTextFill(Color.WHITE);
            }
            Node storeComboNode = shell.lookup("#storeSearchCombo");
            if (storeComboNode instanceof MFXFilterComboBox combo) {
                Store testStore = new Store("Local Test Store", 38.0);
                testStore.setStoreID(1);
                combo.getItems().setAll(testStore);
                combo.selectItem(testStore);
            }
            Button settingsBtn = (Button) shell.lookup("#settingsButton");
            if (settingsBtn != null) {
                settingsBtn.setVisible(true);
                settingsBtn.setManaged(true);
                settingsBtn.setDisable(false);
            }

            // Style active button
            VBox sidebar = (VBox) shell.lookup("#sidebar");
            VBox buttonPane = (VBox) shell.lookup("#buttonPane");
            Label logoLabel = (Label) shell.lookup("#logoLabel");
            Region contentDarken = (Region) shell.lookup("#contentDarken");

            if (expandSidebar && sidebar != null) {
                sidebar.setPrefWidth(260);
                sidebar.setMinWidth(260);
                sidebar.setMaxWidth(260);
                if (logoLabel != null) logoLabel.setContentDisplay(ContentDisplay.LEFT);
                if (contentDarken != null) contentDarken.setVisible(true);
            }

            if (buttonPane != null) {
                for (Node n : buttonPane.getChildren()) {
                    if (n instanceof Button btn) {
                        btn.setContentDisplay(expandSidebar ? ContentDisplay.LEFT : ContentDisplay.GRAPHIC_ONLY);
                        boolean isActive = activeButtonId.equals(btn.getId());
                        if (isActive) {
                            btn.setStyle(expandSidebar
                                    ? "-fx-background-color: #0F60FF;"
                                    : "-fx-background-color: #161D31;");
                            btn.setTextFill(Color.WHITE);
                            if (btn.getGraphic() instanceof SVGPath svg) svg.setFill(Color.WHITE);
                            if (expandSidebar) {
                                DropShadow d = new DropShadow(BlurType.THREE_PASS_BOX, Color.web("#0F60FF", 1.0), 10.0, 0.0, 0.0, 0.0);
                                d.setHeight(21);
                                d.setWidth(21);
                                btn.setEffect(d);
                            }
                        } else {
                            btn.setStyle("-fx-background-color: #283046;");
                            btn.setTextFill(Color.web("#b4b7bd"));
                            if (btn.getGraphic() instanceof SVGPath svg) svg.setFill(Color.web("#b4b7bd"));
                        }
                    }
                }
            }

            // Load page inside contentPane
            FXMLLoader pageLoader = new FXMLLoader(getClass().getResource(pageFxml));
            Parent page = pageLoader.load();
            if (pageCustomizer != null) {
                pageCustomizer.apply(page);
            }
            BorderPane contentPane = (BorderPane) shell.lookup("#contentPane");
            if (contentPane != null) {
                contentPane.setCenter(page);
            }

            renderAndSave(shell, DESKTOP_W, DESKTOP_H, outputDir.resolve(fileName));
            return null;
        });
    }

    private void populateTargetGraphs(Parent page) throws Exception {
        MFXScrollPane scroll = (MFXScrollPane) page.lookup("#graphScrollPane");
        if (scroll == null) return;

        BootstrapPane outer = new BootstrapPane();
        outer.setHgap(15);
        outer.setVgap(15);
        outer.setPadding(new Insets(10));

        BootstrapPane graphsPane = new BootstrapPane();
        graphsPane.setHgap(15);
        graphsPane.setVgap(15);
        BootstrapRow gRow = new BootstrapRow();
        String[][] specs = {
                {"Number of Scripts", "Script #", "true"},
                {"OTC $/Customer", "$/Customer", "true"},
                {"GP ($)", "Gross Profit ($)", "false"},
                {"Scripts on File", "No. of scripts on file", "true"}
        };
        for (String[] spec : specs) {
            Parent tile = new FXMLLoader(getClass().getResource("/views/FXML/GraphTile.fxml")).load();
            populateGraphTile(tile, spec[0], spec[1], Boolean.parseBoolean(spec[2]));
            BootstrapColumn col = new BootstrapColumn(tile);
            col.setBreakpointColumnWidth(Breakpoint.XSMALL, 12);
            col.setBreakpointColumnWidth(Breakpoint.MEDIUM, 6);
            gRow.addColumn(col);
        }
        graphsPane.addRow(gRow);

        BootstrapPane gaugesPane = new BootstrapPane();
        gaugesPane.setHgap(15);
        gaugesPane.setVgap(15);
        BootstrapRow mRow = new BootstrapRow();
        for (int i = 0; i < 2; i++) {
            Parent gaugeTile = new FXMLLoader(getClass().getResource("/views/FXML/GaugeTile.fxml")).load();
            populateGaugeTile(gaugeTile, i == 0 ? 4.38 : 3.75, 5.0);
            BootstrapColumn col = new BootstrapColumn(gaugeTile);
            col.setBreakpointColumnWidth(Breakpoint.XSMALL, 12);
            col.setBreakpointColumnWidth(Breakpoint.LARGE, 12);
            mRow.addColumn(col);
        }
        gaugesPane.addRow(mRow);

        BootstrapRow outerRow = new BootstrapRow();
        BootstrapColumn leftCol = new BootstrapColumn(graphsPane);
        leftCol.setBreakpointColumnWidth(Breakpoint.XSMALL, 12);
        leftCol.setBreakpointColumnWidth(Breakpoint.LARGE, 9);
        BootstrapColumn rightCol = new BootstrapColumn(gaugesPane);
        rightCol.setBreakpointColumnWidth(Breakpoint.XSMALL, 12);
        rightCol.setBreakpointColumnWidth(Breakpoint.LARGE, 3);
        outerRow.addColumn(leftCol);
        outerRow.addColumn(rightCol);
        outer.addRow(outerRow);

        scroll.setContent(outer);
    }

    private void populateGraphTile(Parent tile, String title, String yLabel, boolean showYAxis) {
        Label titleLbl = (Label) tile.lookup("#graphTitle");
        if (titleLbl != null) titleLbl.setText(title);
        Label t1Lbl = (Label) tile.lookup("#target1VarianceLabel");
        Label t2Lbl = (Label) tile.lookup("#target2VarianceLabel");
        Node swap = tile.lookup("#swapViewButton");
        if (!showYAxis) {
            if (t1Lbl != null) t1Lbl.setVisible(false);
            if (t2Lbl != null) t2Lbl.setVisible(false);
            if (swap != null) swap.setVisible(false);
        } else {
            if (t1Lbl != null) t1Lbl.setText("14 over Target 1!");
            if (t2Lbl != null) t2Lbl.setText("28 left until you hit Target 2!");
        }

        StackPane graphPane = (StackPane) tile.lookup("#graphPane");
        if (graphPane == null) return;

        double[] actual = {145, 168, 160, 182, 195, 130, 110};
        double[] t1 = {150, 150, 150, 150, 150, 150, 150};
        double[] t2 = {185, 185, 185, 185, 185, 185, 185};

        LineChart<Number, Number> t2Chart = createLineChart(t2, "/views/CSS/Target2LineChart.css", yLabel, showYAxis);
        LineChart<Number, Number> t1Chart = createLineChart(t1, "/views/CSS/Target1LineChart.css", yLabel, showYAxis);

        WeekdayAxis xAxis = new WeekdayAxis();
        xAxis.setAutoRanging(false);
        xAxis.setLowerBound(0);
        xAxis.setUpperBound(6);
        NumberAxis yAxis = new NumberAxis(0, 220, 40);
        yAxis.setLabel(yLabel);
        yAxis.setTickLabelsVisible(showYAxis);
        yAxis.setTickMarkVisible(showYAxis);

        CurvedFittedAreaChart areaChart = new CurvedFittedAreaChart(xAxis, yAxis);
        areaChart.setLegendVisible(false);
        areaChart.setCreateSymbols(false);
        areaChart.setAnimated(false);
        areaChart.setHorizontalGridLinesVisible(true);
        areaChart.setVerticalGridLinesVisible(false);
        XYChart.Series<Number, Number> s = new XYChart.Series<>();
        for (int i = 0; i < actual.length; i++) s.getData().add(new XYChart.Data<>(i, actual[i]));
        areaChart.getData().add(s);

        graphPane.getChildren().setAll(t2Chart, t1Chart, areaChart);
    }

    private LineChart<Number, Number> createLineChart(double[] vals, String css, String yLabel, boolean showYAxis) {
        WeekdayAxis xAxis = new WeekdayAxis();
        xAxis.setAutoRanging(false);
        xAxis.setLowerBound(0);
        xAxis.setUpperBound(6);
        xAxis.setTickLabelsVisible(false);
        xAxis.setTickMarkVisible(false);
        NumberAxis yAxis = new NumberAxis(0, 220, 40);
        yAxis.setLabel(yLabel);
        yAxis.setTickLabelsVisible(false);
        yAxis.setTickMarkVisible(false);
        LineChart<Number, Number> chart = new LineChart<>(xAxis, yAxis);
        chart.setLegendVisible(false);
        chart.setCreateSymbols(false);
        chart.setAnimated(false);
        chart.setHorizontalGridLinesVisible(false);
        chart.setVerticalGridLinesVisible(false);
        chart.getStylesheets().add(getClass().getResource(css).toExternalForm());
        XYChart.Series<Number, Number> s = new XYChart.Series<>();
        for (int i = 0; i < vals.length; i++) s.getData().add(new XYChart.Data<>(i, vals[i]));
        chart.getData().add(s);
        return chart;
    }

    private void populateGaugeTile(Parent tile, double value, double max) {
        StackPane gaugePane = (StackPane) tile.lookup("#gaugePane");
        if (gaugePane == null) return;
        Gauge gauge = new Gauge(Gauge.SkinType.SLIM);
        gauge.setAnimated(false);
        gauge.setMinValue(0);
        gauge.setMaxValue(max);
        gauge.setValue(value);
        gauge.setBarColor(Color.web("#0F60FF"));
        gauge.setBarBackgroundColor(Color.web("#F3F2F7"));
        gauge.setValueColor(Color.web("#6e6b7b"));
        gauge.setUnitColor(Color.web("#6e6b7b"));
        gauge.setAngleRange(90);
        gauge.setStartAngle(40);
        gaugePane.getChildren().setAll(gauge);
    }

    private void populateRoster(Parent page) throws Exception {
        GridPane weekdayBox = (GridPane) page.lookup("#weekdayBox");
        String[] days = {"Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"};
        String[] dates = {"07/12/2026", "08/12/2026", "09/12/2026", "10/12/2026", "11/12/2026", "12/12/2026", "13/12/2026"};
        if (weekdayBox != null) {
            for (int i = 0; i < 7; i++) {
                Parent dayCard = new FXMLLoader(getClass().getResource("/views/FXML/RosterDayCard.fxml")).load();
                ((Label) dayCard.lookup("#weekdayLbl")).setText(days[i]);
                ((Label) dayCard.lookup("#dateLbl")).setText(dates[i]);
                Label eventLbl = (Label) dayCard.lookup("#eventLbl");
                if (i == 2) eventLbl.setText("Staff Training");
                else eventLbl.setText("");
                Region hl = (Region) dayCard.lookup("#selectionHighlight");
                if (hl != null && i == 0) hl.setStyle("-fx-background-color: #0F60FF;");
                weekdayBox.add(dayCard, i, 0);
            }
        }
        String[] boxIds = {"#monBox", "#tueBox", "#wedBox", "#thuBox", "#friBox", "#satBox", "#sunBox"};
        String[][] staff = {
                {"L", "Local A.", "Pharmacist", "#37474F", "9:00", "AM", "5:30", "PM", "false"},
                {"S", "Sarah K.", "Dispensary Tech", "#0F60FF", "8:30", "AM", "5:00", "PM", "false"},
                {"M", "Mark T.", "Retail Assistant", "#2E7D32", "10:00", "AM", "4:00", "PM", "true"}
        };
        for (int d = 0; d < 5; d++) {
            VBox box = (VBox) page.lookup(boxIds[d]);
            if (box == null) continue;
            for (int s = 0; s < (d == 2 ? 3 : 2); s++) {
                String[] st = staff[s];
                Parent card = new FXMLLoader(getClass().getResource("/views/FXML/ShiftCard.fxml")).load();
                Label icon = (Label) card.lookup("#employeeIcon");
                icon.setText(st[0]);
                icon.setStyle("-fx-background-color: " + st[3] + "; -fx-background-radius: 50;");
                icon.setTextFill(Color.WHITE);
                ((Label) card.lookup("#employeeName")).setText(st[1]);
                ((Label) card.lookup("#employeeRole")).setText(st[2]);
                ((Label) card.lookup("#startTime")).setText(st[4]);
                ((Label) card.lookup("#startAMPM")).setText(st[5]);
                ((Label) card.lookup("#endTime")).setText(st[6]);
                ((Label) card.lookup("#endAMPM")).setText(st[7]);
                if (Boolean.parseBoolean(st[8]) && d == 2) {
                    Node blur = card.lookup("#blurBG");
                    Node lbl = card.lookup("#leaveLabel");
                    if (blur != null) blur.setVisible(true);
                    if (lbl != null) lbl.setVisible(true);
                }
                box.getChildren().add(card);
            }
        }
    }

    private void setMonthField(Parent page, String text) {
        Node n = page.lookup("#monthTextField");
        if (n instanceof MFXTextField tf) tf.setText(text);
    }

    private void hideSpinners(Parent page) {
        for (Node n : page.lookupAll(".mfx-progress-spinner")) {
            n.setVisible(false);
        }
    }

    private void openDrawer(Parent page, String drawerId) {
        Node darken = page.lookup("#contentDarken");
        if (darken != null) darken.setVisible(true);
        Node drawer = page.lookup("#" + drawerId);
        if (drawer != null) {
            drawer.setVisible(true);
            drawer.setTranslateX(0);
        }
    }

    private void renderAndSave(Parent root, int width, int height, Path target) throws IOException {
        Scene scene = new Scene(root, width, height);
        scene.setFill(Color.web("#EDF0F7"));
        if (root instanceof Region region) {
            region.setPrefSize(width, height);
            region.resize(width, height);
        }
        root.applyCss();
        root.layout();
        // Second layout pass settles nested BootstrapPane / TableView / Medusa gauges
        root.applyCss();
        root.layout();

        WritableImage fxImage = scene.snapshot(null);
        BufferedImage buffered = SwingFXUtils.fromFXImage(fxImage, null);
        ImageIO.write(buffered, "png", target.toFile());
    }

    private static void loadFonts() {
        String[] fonts = {
                "Montserrat_Thin.otf", "Montserrat_ExtraLight.otf", "Montserrat_Light.otf",
                "Montserrat_Regular.otf", "Montserrat_Medium.otf", "Montserrat_SemiBold.otf",
                "Montserrat_Bold.otf", "Montserrat_ExtraBold.otf", "Montserrat_Black.otf"
        };
        for (String f : fonts) {
            try (InputStream is = JavaFxVisualBaselineCapture.class.getResourceAsStream("/fonts/Montserrat/" + f)) {
                if (is != null) Font.loadFont(is, 16);
            } catch (IOException ignored) {
            }
        }
    }

    private static <T> T onFx(Callable<T> task) throws Exception {
        FutureTask<T> future = new FutureTask<>(task);
        Platform.runLater(future);
        return future.get(30, TimeUnit.SECONDS);
    }
}
