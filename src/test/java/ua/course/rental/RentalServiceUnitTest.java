package ua.course.rental;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.mockito.ArgumentCaptor;

/** ЛР9: unit tests — RentalService ізольовано, репозиторії та політика замінені Mockito. */
@DisplayName("Unit: RentalService")
class RentalServiceUnitTest {
    EquipmentRepository equipment;
    RentalRepository rentals;
    RentalPolicy policy;
    RentalService service;

    @BeforeEach
    void setUp() throws Exception {
        equipment = mock(EquipmentRepository.class);
        rentals = mock(RentalRepository.class);
        policy = mock(RentalPolicy.class);
        when(policy.isAllowed(any(), anyInt(), anyInt())).thenReturn(true);
        when(rentals.create(any())).thenAnswer(call -> {
            RentalOrder o = call.getArgument(0);
            var i = o.item();
            return new RentalOrder(1, o.reference(), o.days(), o.premium(), o.total(), o.lateFee(), o.status(),
                    new RentalItem(1, i.equipmentId(), i.quantity(), i.dailyRate()));
        });
        service = new RentalService(equipment, rentals, policy);
    }

    @Test
    @DisplayName("calculateTotal = ціна × кількість × дні")
    void calculateTotal() {
        assertEquals(60000, service.calculateTotal(10000, 2, 3));
        assertEquals(100, service.calculateTotal(100, 1, 1));
        assertEquals(1_000_000L * 20 * 30, service.calculateTotal(1_000_000, 20, 30));
    }

    @ParameterizedTest(name = "ціна={0}, кількість={1}, дні={2}")
    @CsvSource({"99,1,1", "1000001,1,1", "100,0,1", "100,21,1", "100,1,0", "100,1,31"})
    @DisplayName("calculateTotal поза межами → IllegalArgumentException")
    void calculateTotal_outOfRange(long rate, int quantity, int days) {
        assertThrows(IllegalArgumentException.class, () -> service.calculateTotal(rate, quantity, days));
    }

    @ParameterizedTest(name = "ціна={0}, кількість={1}, premium={2} → {3}")
    @CsvSource({
            "49999, 20, false, true",
            "49999, 20, true,  true",
            "50000,  1, false, false",
            "50000,  5, true,  true",
            "50000,  6, true,  false",
            "1000000, 5, true, true"
    })
    @DisplayName("isRentalAllowed: персональне правило варіанта 17")
    void personalRule(long rate, int quantity, boolean premium, boolean expected) {
        assertEquals(expected, service.isRentalAllowed(rate, quantity, 1, premium));
    }

    @Test
    @DisplayName("rent зберігає Active-оренду зі знімком ціни та сумою")
    void rent_success() throws Exception {
        var item = new Equipment(7, "CAM", 10000, 5);
        when(equipment.findById(7)).thenReturn(item);

        var result = service.rent(new RentalRequest("R-1", 7, 2, 3, false));

        var captor = ArgumentCaptor.forClass(RentalOrder.class);
        verify(rentals).create(captor.capture());
        var order = captor.getValue();
        assertEquals(60000, order.total());
        assertEquals(0, order.lateFee());
        assertEquals(RentalStatus.Active, order.status());
        assertEquals(10000, order.item().dailyRate());
        assertEquals(1, result.id());
        verify(policy).isAllowed(item, 2, 3);
    }

    @Test
    @DisplayName("rent: нестача залишку → відмова без зовнішньої перевірки і без запису")
    void rent_insufficientStock() throws Exception {
        when(equipment.findById(7)).thenReturn(new Equipment(7, "CAM", 10000, 1));

        assertThrows(RentalRejectedException.class, () -> service.rent(new RentalRequest("R-2", 7, 2, 1, false)));
        verifyNoInteractions(policy);
        verify(rentals, never()).create(any());
    }

    @Test
    @DisplayName("rent: персональна відмова не викликає RentalPolicy")
    void rent_personalRuleRejects() throws Exception {
        when(equipment.findById(7)).thenReturn(new Equipment(7, "PRO", 50000, 10));

        assertThrows(RentalRejectedException.class, () -> service.rent(new RentalRequest("R-3", 7, 1, 1, false)));
        verifyNoInteractions(policy);
        verify(rentals, never()).create(any());
    }

    @Test
    @DisplayName("rent: зовнішня відмова → RentalRejectedException без запису")
    void rent_policyRejects() throws Exception {
        when(equipment.findById(7)).thenReturn(new Equipment(7, "CAM", 10000, 5));
        when(policy.isAllowed(any(), anyInt(), anyInt())).thenReturn(false);

        assertThrows(RentalRejectedException.class, () -> service.rent(new RentalRequest("R-4", 7, 1, 1, false)));
        verify(rentals, never()).create(any());
    }

    @Test
    @DisplayName("rent: відсутнє обладнання → IllegalArgumentException")
    void rent_missingEquipment() throws Exception {
        when(equipment.findById(anyLong())).thenReturn(null);
        assertThrows(IllegalArgumentException.class, () -> service.rent(new RentalRequest("R-5", 99, 1, 1, false)));
    }

    @ParameterizedTest
    @CsvSource(value = {"NULL,1", "'',1", "'   ',1", "R,0", "R,-1"}, nullValues = "NULL")
    @DisplayName("rent: некоректна заявка → IllegalArgumentException без звернення до БД")
    void rent_invalidRequest(String reference, long equipmentId) {
        assertThrows(IllegalArgumentException.class,
                () -> service.rent(new RentalRequest(reference, equipmentId, 1, 1, false)));
        verifyNoInteractions(equipment, rentals, policy);
    }

    @Test
    @DisplayName("rent: reference довший за 40 символів → IllegalArgumentException")
    void rent_tooLongReference() {
        assertThrows(IllegalArgumentException.class,
                () -> service.rent(new RentalRequest("R".repeat(41), 1, 1, 1, false)));
    }

    @Test
    @DisplayName("returnRental: Active → Returned, сума збережена, lateFee = 0")
    void returnRental_success() throws Exception {
        var active = new RentalOrder(5, "R", 2, false, 20000, 0, RentalStatus.Active, new RentalItem(1, 7, 1, 10000));
        when(rentals.findById(5)).thenReturn(active);

        var result = service.returnRental(5);

        assertEquals(RentalStatus.Returned, result.status());
        assertEquals(20000, result.total());
        assertEquals(0, result.lateFee());
        verify(rentals).markReturned(5, 0);
        verifyNoInteractions(policy);
    }

    @Test
    @DisplayName("returnRental: повторне повернення → RentalRejectedException")
    void returnRental_alreadyReturned() throws Exception {
        when(rentals.findById(5)).thenReturn(
                new RentalOrder(5, "R", 2, false, 20000, 0, RentalStatus.Returned, new RentalItem(1, 7, 1, 10000)));

        assertThrows(RentalRejectedException.class, () -> service.returnRental(5));
        verify(rentals, never()).markReturned(anyLong(), anyLong());
    }

    @Test
    @DisplayName("returnRental: некоректний або відсутній id → IllegalArgumentException")
    void returnRental_invalidId() throws Exception {
        assertThrows(IllegalArgumentException.class, () -> service.returnRental(0));
        when(rentals.findById(42)).thenReturn(null);
        assertThrows(IllegalArgumentException.class, () -> service.returnRental(42));
    }

    @Test
    @DisplayName("Конструктор не приймає null-залежностей")
    void constructor_rejectsNulls() {
        assertThrows(NullPointerException.class, () -> new RentalService(null, rentals, policy));
        assertThrows(NullPointerException.class, () -> new RentalService(equipment, null, policy));
        assertThrows(NullPointerException.class, () -> new RentalService(equipment, rentals, null));
    }
}
