package ua.course.rental;

import static io.restassured.RestAssured.given;
import static org.hamcrest.Matchers.equalTo;
import static org.hamcrest.Matchers.greaterThan;
import static org.hamcrest.Matchers.not;
import static org.hamcrest.Matchers.emptyOrNullString;
import static org.junit.jupiter.api.Assertions.assertEquals;

import io.restassured.RestAssured;
import io.restassured.http.ContentType;
import io.restassured.response.ValidatableResponse;
import java.util.Map;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.MethodOrderer;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestMethodOrder;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * ЛР6: автоматизоване тестування REST API.
 * Справжній SUT (Spring Boot на випадковому порту) + PostgreSQL у Testcontainers.
 * Тести звертаються до системи лише через HTTP; кожен тест створює власні дані.
 */
@Testcontainers
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {"RENTAL_POLICY_URL=", "spring.flyway.enabled=false"})
@TestMethodOrder(MethodOrderer.Random.class)
@DisplayName("REST API: обладнання та оренди")
class RentalApiIT {
    static final long STANDARD_RATE = 10000;      // 100 грн
    static final long PREMIUM_THRESHOLD = 50000;  // 500 грн

    @Container
    static final PostgreSQLContainer<?> postgres = new PostgreSQLContainer<>("postgres:17.6-alpine");

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        Flyway.configure().dataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword())
                .locations("classpath:db/migration").executeInTransaction(false).load().migrate();
        registry.add("spring.datasource.url", postgres::getJdbcUrl);
        registry.add("spring.datasource.username", postgres::getUsername);
        registry.add("spring.datasource.password", postgres::getPassword);
    }

    @LocalServerPort int port;
    @Autowired JdbcTemplate jdbc;

    @BeforeEach
    void configureClient() {
        RestAssured.baseURI = "http://127.0.0.1";
        RestAssured.port = port;
    }

    // ---------- допоміжні методи ----------

    static String unique(String prefix) {
        return prefix + "-" + UUID.randomUUID().toString().substring(0, 8);
    }

    ValidatableResponse postEquipment(String code, long dailyRate, int stock) {
        return given().contentType(ContentType.JSON)
                .body(Map.of("code", code, "dailyRate", dailyRate, "stock", stock))
                .when().post("/equipment").then();
    }

    long createEquipment(long dailyRate, int stock) {
        return postEquipment(unique("EQ"), dailyRate, stock).statusCode(201).extract().jsonPath().getLong("id");
    }

    ValidatableResponse postRental(String reference, long equipmentId, int quantity, int days, boolean premium) {
        return given().contentType(ContentType.JSON)
                .body(Map.of("reference", reference, "equipmentId", equipmentId,
                        "quantity", quantity, "days", days, "premium", premium))
                .when().post("/rentals").then();
    }

    long createRental(long equipmentId) {
        return postRental(unique("RENT"), equipmentId, 1, 2, false).statusCode(201).extract().jsonPath().getLong("id");
    }

    ValidatableResponse getRental(long id) { return given().when().get("/rentals/{id}", id).then(); }

    ValidatableResponse returnRental(long id) { return given().when().post("/rentals/{id}/return", id).then(); }

    int rentalsWithReference(String reference) {
        return jdbc.queryForObject("SELECT count(*) FROM rentals WHERE reference=?", Integer.class, reference);
    }

    // ---------- 1. POST — створення ресурсу ----------

    @Test
    @DisplayName("POST /equipment → 201, id, Location і поля ресурсу")
    void createEquipment_returns201WithIdAndFields() {
        String code = unique("CAM");

        var response = postEquipment(code, STANDARD_RATE, 5)
                .statusCode(201)
                .contentType(ContentType.JSON)
                .body("id", greaterThan(0))
                .body("code", equalTo(code))
                .body("dailyRate", equalTo((int) STANDARD_RATE))
                .body("stock", equalTo(5))
                .extract();

        long id = response.jsonPath().getLong("id");
        assertEquals("/equipment/" + id, java.net.URI.create(response.header("Location")).getPath());
    }

    @Test
    @DisplayName("POST /rentals → 201, сума = ціна × кількість × дні, статус Active")
    void createRental_returns201WithCalculatedTotal() {
        long equipmentId = createEquipment(STANDARD_RATE, 5);
        String reference = unique("RENT");

        var response = postRental(reference, equipmentId, 2, 3, false)
                .statusCode(201)
                .body("id", greaterThan(0))
                .body("reference", equalTo(reference))
                .body("total", equalTo(60000))
                .body("lateFee", equalTo(0))
                .body("status", equalTo("Active"))
                .body("item.equipmentId", equalTo((int) equipmentId))
                .body("item.quantity", equalTo(2))
                .body("item.dailyRate", equalTo((int) STANDARD_RATE))
                .extract();

        assertEquals("/rentals/" + response.jsonPath().getLong("id"),
                java.net.URI.create(response.header("Location")).getPath());
    }

    // ---------- 2. GET за id ----------

    @Test
    @DisplayName("GET /equipment/{id} → 200, дані відповідають створеному ресурсу")
    void getEquipment_returnsCreatedResource() {
        String code = unique("DRILL");
        long id = postEquipment(code, 25000, 7).statusCode(201).extract().jsonPath().getLong("id");

        given().when().get("/equipment/{id}", id).then()
                .statusCode(200)
                .body("id", equalTo((int) id))
                .body("code", equalTo(code))
                .body("dailyRate", equalTo(25000))
                .body("stock", equalTo(7));
    }

    // ---------- 3. GET неіснуючого ресурсу ----------

    @Test
    @DisplayName("GET неіснуючих обладнання та оренди → 404 з code і message")
    void getMissingResources_returns404WithErrorContract() {
        given().when().get("/equipment/{id}", Long.MAX_VALUE).then()
                .statusCode(404)
                .contentType(ContentType.JSON)
                .body("code", equalTo("NOT_FOUND"))
                .body("message", not(emptyOrNullString()));

        getRental(Long.MAX_VALUE)
                .statusCode(404)
                .body("code", equalTo("NOT_FOUND"))
                .body("message", not(emptyOrNullString()));
    }

    // ---------- 4. Action endpoint ----------

    @Test
    @DisplayName("POST /rentals/{id}/return → 200, статус Returned, сума і lateFee збережені")
    void returnRental_returns200AndReturnedState() {
        long equipmentId = createEquipment(STANDARD_RATE, 5);
        long rentalId = createRental(equipmentId);

        returnRental(rentalId)
                .statusCode(200)
                .body("id", equalTo((int) rentalId))
                .body("status", equalTo("Returned"))
                .body("total", equalTo(20000))
                .body("lateFee", equalTo(0));

        getRental(rentalId).statusCode(200).body("status", equalTo("Returned"));
    }

    // ---------- 5. Повторна дія → 409 ----------

    @Test
    @DisplayName("Повторне повернення → 409 RENTAL_CONFLICT")
    void repeatedReturn_returns409WithErrorContract() {
        long rentalId = createRental(createEquipment(STANDARD_RATE, 5));
        returnRental(rentalId).statusCode(200);

        returnRental(rentalId)
                .statusCode(409)
                .contentType(ContentType.JSON)
                .body("code", equalTo("RENTAL_CONFLICT"))
                .body("message", not(emptyOrNullString()));
    }

    // ---------- 6. Незмінність після відхилення ----------

    @Test
    @DisplayName("Після 409 на повторне повернення GET показує незмінну оренду")
    void rejectedReturn_doesNotChangeRental() {
        long rentalId = createRental(createEquipment(STANDARD_RATE, 5));
        returnRental(rentalId).statusCode(200);
        String before = getRental(rentalId).statusCode(200).extract().asString();

        returnRental(rentalId).statusCode(409);

        String after = getRental(rentalId).statusCode(200).extract().asString();
        assertEquals(before, after);
    }

    @Test
    @DisplayName("Нестача обладнання → 409, оренда не створюється, обладнання не змінюється")
    void insufficientStock_returns409AndNothingIsStored() {
        long equipmentId = createEquipment(STANDARD_RATE, 3);
        String equipmentBefore = given().get("/equipment/{id}", equipmentId).then().extract().asString();
        String reference = unique("NOSTOCK");

        postRental(reference, equipmentId, 4, 1, false)
                .statusCode(409)
                .body("code", equalTo("RENTAL_CONFLICT"))
                .body("message", not(emptyOrNullString()));

        assertEquals(0, rentalsWithReference(reference));
        given().get("/equipment/{id}", equipmentId).then().statusCode(200)
                .body(equalTo(equipmentBefore));
    }

    // ---------- 7. Персональне бізнес-правило (варіант 17) ----------

    @ParameterizedTest(name = "[{index}] ціна={0}, кількість={1}, premium={2} → {3}")
    @CsvSource({
            // ціна < 500 грн: загальні межі для будь-якого клієнта
            "49999, 20, false, 201, 2999940",
            // рівно 500 грн: звичайному клієнту заборонено
            "50000,  1, false, 409, 0",
            // 500 грн, преміальний, межа 5 одиниць — дозволено
            "50000,  5, true,  201, 750000",
            // 500 грн, преміальний, 6 одиниць — заборонено
            "50000,  6, true,  409, 0",
            // дорожче 500 грн, преміальний, 1 одиниця — дозволено
            "80000,  1, true,  201, 240000"
    })
    @DisplayName("Персональне правило: від 500 грн — лише преміальний клієнт і не більше 5 одиниць")
    void personalRule(long dailyRate, int quantity, boolean premium, int expectedStatus, long expectedTotal) {
        long equipmentId = createEquipment(dailyRate, 20);
        String reference = unique("RULE");
        int days = 3;

        var response = postRental(reference, equipmentId, quantity, days, premium).statusCode(expectedStatus);

        if (expectedStatus == 201) {
            long id = response.extract().jsonPath().getLong("id");
            getRental(id).statusCode(200)
                    .body("total", equalTo((int) expectedTotal))
                    .body("premium", equalTo(premium))
                    .body("status", equalTo("Active"))
                    .body("item.quantity", equalTo(quantity))
                    .body("item.dailyRate", equalTo((int) dailyRate));
            assertEquals(1, rentalsWithReference(reference));
        } else {
            response.body("code", equalTo("RENTAL_CONFLICT")).body("message", not(emptyOrNullString()));
            assertEquals(0, rentalsWithReference(reference));
        }
    }

    // ---------- Некоректні дані ----------

    @Test
    @DisplayName("Некоректна заявка (21 одиниця) → 400 INVALID_REQUEST")
    void invalidQuantity_returns400() {
        long equipmentId = createEquipment(STANDARD_RATE, 30);
        String reference = unique("BAD");

        postRental(reference, equipmentId, 21, 1, false)
                .statusCode(400)
                .body("code", equalTo("INVALID_REQUEST"))
                .body("message", not(emptyOrNullString()));
        assertEquals(0, rentalsWithReference(reference));
    }

    @Test
    @DisplayName("Дубльований код обладнання → 409 DUPLICATE_RESOURCE")
    void duplicateEquipmentCode_returns409() {
        String code = unique("DUP");
        postEquipment(code, STANDARD_RATE, 1).statusCode(201);

        postEquipment(code, STANDARD_RATE, 1)
                .statusCode(409)
                .body("code", equalTo("DUPLICATE_RESOURCE"));
    }

    // ---------- 8. Workflow: POST → GET → action → GET ----------

    @Test
    @DisplayName("Workflow: POST equipment → POST rental → GET → return → GET")
    void fullWorkflow_passesIdsBetweenRequests() {
        long equipmentId = postEquipment(unique("WF"), 30000, 4)
                .statusCode(201).extract().jsonPath().getLong("id");

        String reference = unique("WF-RENT");
        var created = postRental(reference, equipmentId, 2, 5, false).statusCode(201).extract();
        long rentalId = created.jsonPath().getLong("id");
        assertEquals("/rentals/" + rentalId, java.net.URI.create(created.header("Location")).getPath());

        getRental(rentalId).statusCode(200)
                .body("reference", equalTo(reference))
                .body("status", equalTo("Active"))
                .body("total", equalTo(300000))
                .body("item.equipmentId", equalTo((int) equipmentId));

        returnRental(rentalId).statusCode(200).body("status", equalTo("Returned"));

        getRental(rentalId).statusCode(200)
                .body("status", equalTo("Returned"))
                .body("total", equalTo(300000))
                .body("lateFee", equalTo(0));

        // залишок перевіряється, але оформлення й повернення його не змінюють
        given().get("/equipment/{id}", equipmentId).then().statusCode(200).body("stock", equalTo(4));
    }
}
