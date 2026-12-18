package com.shu.auth.application.service;

import com.shu.auth.application.dto.RegistrationCommand;
import com.shu.auth.application.dto.UpdateProfileCommand;
import com.shu.auth.application.port.out.PasswordHasher;
import com.shu.auth.application.port.out.TokenProvider;
import com.shu.auth.application.port.out.TokenRevocationPort;
import com.shu.auth.domain.exception.AuthenticationException;
import com.shu.auth.domain.exception.ProfileValidationException;
import com.shu.auth.domain.exception.RegistrationException;
import com.shu.auth.domain.exception.UserNotFoundException;
import com.shu.auth.domain.model.RefreshSession;
import com.shu.auth.domain.model.Role;
import com.shu.auth.domain.model.User;
import com.shu.auth.domain.repository.RefreshSessionRepository;
import com.shu.auth.domain.repository.UserRepository;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class AuthServiceTest {

    @Test
    void registerCreatesClient() {
        UserRepository users = Mockito.mock(UserRepository.class);
        RefreshSessionRepository sessions = Mockito.mock(RefreshSessionRepository.class);
        PasswordHasher passwords = Mockito.mock(PasswordHasher.class);
        TokenProvider tokens = Mockito.mock(TokenProvider.class);
        TokenRevocationPort revocations = Mockito.mock(TokenRevocationPort.class);
        Mockito.when(passwords.hash("secret123")).thenReturn("bcrypt-hash");
        Mockito.when(users.save(Mockito.any(User.class))).thenAnswer(invocation -> invocation.getArgument(0));

        AuthService service = new AuthService(
                users,
                sessions,
                passwords,
                tokens,
                revocations,
                900,
                30);
        var result = service.register(new RegistrationCommand(
                " User@Example.com ",
                "secret123",
                Role.CLIENT));

        assertEquals("user@example.com", result.email());
        assertEquals(Role.CLIENT, result.role());
        assertEquals("user", result.displayName());
        assertTrue(result.publicId().startsWith("id-"));
    }

    @Test
    void registerUsesCustomDisplayNameWhenProvided() {
        UserRepository users = Mockito.mock(UserRepository.class);
        PasswordHasher passwords = Mockito.mock(PasswordHasher.class);
        Mockito.when(passwords.hash("secret123")).thenReturn("bcrypt-hash");
        Mockito.when(users.save(Mockito.any(User.class))).thenAnswer(invocation -> invocation.getArgument(0));

        AuthService service = new AuthService(
                users,
                Mockito.mock(RefreshSessionRepository.class),
                passwords,
                Mockito.mock(TokenProvider.class),
                Mockito.mock(TokenRevocationPort.class),
                900,
                30);

        var result = service.register(new RegistrationCommand(
                "ivan@example.com",
                "secret123",
                Role.CLIENT,
                "  Иван Читатель  "));

        assertEquals("Иван Читатель", result.displayName());
        assertTrue(result.publicId().startsWith("id-"));
    }

    @Test
    void registerRejectsExistingEmail() {
        UserRepository users = Mockito.mock(UserRepository.class);
        Mockito.when(users.findByEmail("used@example.com")).thenReturn(Optional.of(
                new User(
                        UUID.randomUUID(),
                        "used@example.com",
                        "hash",
                        Role.CLIENT)));

        AuthService service = new AuthService(
                users,
                Mockito.mock(RefreshSessionRepository.class),
                Mockito.mock(PasswordHasher.class),
                Mockito.mock(TokenProvider.class),
                Mockito.mock(TokenRevocationPort.class),
                900,
                30);

        assertThrows(
                RegistrationException.class,
                () -> service.register(new RegistrationCommand(
                        "used@example.com",
                        "secret123",
                        Role.CLIENT)));
    }

    @Test
    void becomeSellerUpgradesClientToSellerAndIssuesTokens() {
        UUID userId = UUID.randomUUID();
        UserRepository users = Mockito.mock(UserRepository.class);
        RefreshSessionRepository sessions = Mockito.mock(RefreshSessionRepository.class);
        TokenProvider tokens = Mockito.mock(TokenProvider.class);

        User client = new User(userId, "buyer@example.com", "hash", Role.CLIENT);
        Mockito.when(tokens.parseAccessToken("access-jwt"))
                .thenReturn(new TokenProvider.ParsedAccessToken(
                        userId.toString(), "jti-1", Instant.now().plusSeconds(600)));
        Mockito.when(users.findById(userId)).thenReturn(Optional.of(client));
        Mockito.when(users.save(Mockito.any(User.class))).thenAnswer(inv -> inv.getArgument(0));
        Mockito.when(tokens.createRefreshToken()).thenReturn("new-refresh");
        Mockito.when(tokens.createAccessToken(Mockito.any(User.class))).thenReturn("seller-jwt");
        Mockito.when(sessions.save(Mockito.any(RefreshSession.class))).thenAnswer(inv -> inv.getArgument(0));

        AuthService service = new AuthService(
                users,
                sessions,
                Mockito.mock(PasswordHasher.class),
                tokens,
                Mockito.mock(TokenRevocationPort.class),
                900,
                30);

        var result = service.becomeSeller("access-jwt", "old-refresh");

        ArgumentCaptor<User> userCaptor = ArgumentCaptor.forClass(User.class);
        Mockito.verify(users).save(userCaptor.capture());
        assertEquals(Role.SELLER, userCaptor.getValue().role());
        Mockito.verify(sessions).revoke(AuthService.hashRefreshToken("old-refresh"));
        assertEquals("seller-jwt", result.accessToken());
        assertEquals("new-refresh", result.refreshToken());
    }

    @Test
    void becomeSellerIsIdempotentForExistingSeller() {
        UUID userId = UUID.randomUUID();
        UserRepository users = Mockito.mock(UserRepository.class);
        RefreshSessionRepository sessions = Mockito.mock(RefreshSessionRepository.class);
        TokenProvider tokens = Mockito.mock(TokenProvider.class);

        User seller = new User(userId, "seller@example.com", "hash", Role.SELLER);
        Mockito.when(tokens.parseAccessToken("access-jwt"))
                .thenReturn(new TokenProvider.ParsedAccessToken(
                        userId.toString(), "jti-2", Instant.now().plusSeconds(600)));
        Mockito.when(users.findById(userId)).thenReturn(Optional.of(seller));
        Mockito.when(tokens.createRefreshToken()).thenReturn("new-refresh");
        Mockito.when(tokens.createAccessToken(seller)).thenReturn("seller-jwt");
        Mockito.when(sessions.save(Mockito.any(RefreshSession.class))).thenAnswer(inv -> inv.getArgument(0));

        AuthService service = new AuthService(
                users,
                sessions,
                Mockito.mock(PasswordHasher.class),
                tokens,
                Mockito.mock(TokenRevocationPort.class),
                900,
                30);

        var result = service.becomeSeller("access-jwt", null);

        Mockito.verify(users, Mockito.never()).save(Mockito.any(User.class));
        assertEquals("seller-jwt", result.accessToken());
    }

    @Test
    void becomeSellerRejectsMissingAccessToken() {
        AuthService service = new AuthService(
                Mockito.mock(UserRepository.class),
                Mockito.mock(RefreshSessionRepository.class),
                Mockito.mock(PasswordHasher.class),
                Mockito.mock(TokenProvider.class),
                Mockito.mock(TokenRevocationPort.class),
                900,
                30);

        assertThrows(AuthenticationException.class, () -> service.becomeSeller(null, null));
    }

    @Test
    void becomeSellerRejectsNonClientRole() {
        UUID userId = UUID.randomUUID();
        UserRepository users = Mockito.mock(UserRepository.class);
        TokenProvider tokens = Mockito.mock(TokenProvider.class);

        User moderator = new User(userId, "mod@example.com", "hash", Role.MODERATOR);
        Mockito.when(tokens.parseAccessToken("mod-jwt"))
                .thenReturn(new TokenProvider.ParsedAccessToken(
                        userId.toString(), "jti-3", Instant.now().plusSeconds(600)));
        Mockito.when(users.findById(userId)).thenReturn(Optional.of(moderator));

        AuthService service = new AuthService(
                users,
                Mockito.mock(RefreshSessionRepository.class),
                Mockito.mock(PasswordHasher.class),
                tokens,
                Mockito.mock(TokenRevocationPort.class),
                900,
                30);

        assertThrows(RegistrationException.class, () -> service.becomeSeller("mod-jwt", null));
    }

    @Test
    void getProfileAndUpdateProfileValidateAndPersistFields() {
        UUID userId = UUID.randomUUID();
        UserRepository users = Mockito.mock(UserRepository.class);
        TokenProvider tokens = Mockito.mock(TokenProvider.class);

        User user = new User(
                userId,
                "reader@example.com",
                "hash",
                Role.CLIENT,
                "reader",
                User.defaultPublicId(userId),
                null);
        Mockito.when(tokens.parseAccessToken("jwt"))
                .thenReturn(new TokenProvider.ParsedAccessToken(
                        userId.toString(), "jti-4", Instant.now().plusSeconds(600)));
        Mockito.when(users.findById(userId)).thenReturn(Optional.of(user));
        Mockito.when(users.save(Mockito.any(User.class))).thenAnswer(inv -> inv.getArgument(0));

        AuthService service = new AuthService(
                users,
                Mockito.mock(RefreshSessionRepository.class),
                Mockito.mock(PasswordHasher.class),
                tokens,
                Mockito.mock(TokenRevocationPort.class),
                900,
                30);

        var loaded = service.getProfile("jwt");
        assertEquals("reader", loaded.displayName());
        assertNull(loaded.avatarUrl());

        var updatedHttp = service.updateProfile(
                "jwt",
                new UpdateProfileCommand("  Анна Книголюб  ", "https://example.com/a.jpg"));
        assertEquals("Анна Книголюб", updatedHttp.displayName());
        assertEquals("https://example.com/a.jpg", updatedHttp.avatarUrl());
        assertEquals(user.publicId(), updatedHttp.publicId());

        var updatedDataImg = service.updateProfile(
                "jwt",
                new UpdateProfileCommand("Анна", "data:image/png;base64,iVBORw0KGgo="));
        assertEquals("data:image/png;base64,iVBORw0KGgo=", updatedDataImg.avatarUrl());

        assertThrows(
                ProfileValidationException.class,
                () -> service.updateProfile("jwt", new UpdateProfileCommand("Анна", "javascript:alert(1)")));
        assertThrows(
                ProfileValidationException.class,
                () -> service.updateProfile("jwt", new UpdateProfileCommand("A", null)));
    }

    @Test
    void getPublicProfileAndBatchExposeOnlyPublicFields() {
        UUID u1 = UUID.randomUUID();
        UUID u2 = UUID.randomUUID();
        UserRepository users = Mockito.mock(UserRepository.class);
        User user1 = new User(u1, "u1@example.com", "hash", Role.CLIENT, "Алиса", "id-11111111", "https://img/1.png");
        User user2 = new User(u2, "u2@example.com", "hash", Role.SELLER, "Борис", "id-22222222", null);

        Mockito.when(users.findById(u1)).thenReturn(Optional.of(user1));
        Mockito.when(users.findById(Mockito.argThat(id -> id != null && !id.equals(u1)))).thenReturn(Optional.empty());
        Mockito.when(users.findAllByIds(List.of(u1, u2))).thenReturn(List.of(user1, user2));

        AuthService service = new AuthService(
                users,
                Mockito.mock(RefreshSessionRepository.class),
                Mockito.mock(PasswordHasher.class),
                Mockito.mock(TokenProvider.class),
                Mockito.mock(TokenRevocationPort.class),
                900,
                30);

        var pub = service.getPublicProfile(u1);
        assertEquals("Алиса", pub.displayName());
        assertEquals("id-11111111", pub.publicId());
        assertEquals("https://img/1.png", pub.avatarUrl());

        assertThrows(UserNotFoundException.class, () -> service.getPublicProfile(UUID.randomUUID()));

        var batch = service.getPublicProfiles(List.of(u1, u2, u1));
        assertEquals(2, batch.size());
        assertEquals("Борис", batch.get(1).displayName());
    }
}
