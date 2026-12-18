package com.shu.auth.infrastructure.config;

import com.shu.auth.application.port.out.PasswordHasher;
import com.shu.auth.domain.model.Role;
import com.shu.auth.domain.model.User;
import com.shu.auth.domain.repository.UserRepository;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;
import org.springframework.boot.DefaultApplicationArguments;

import java.util.Optional;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;

class DefaultModeratorInitializerTest {

    @Test
    void createsDefaultModeratorWhenMissing() {
        UserRepository users = Mockito.mock(UserRepository.class);
        PasswordHasher passwords = Mockito.mock(PasswordHasher.class);
        Mockito.when(users.findByEmail("moderator@shu.local")).thenReturn(Optional.empty());
        Mockito.when(passwords.hash("moderator123")).thenReturn("hashed-password");

        DefaultModeratorInitializer initializer = new DefaultModeratorInitializer(
                users,
                passwords,
                " Moderator@Shu.Local ",
                "moderator123");

        initializer.run(new DefaultApplicationArguments());

        ArgumentCaptor<User> captor = ArgumentCaptor.forClass(User.class);
        Mockito.verify(users).save(captor.capture());
        assertEquals("moderator@shu.local", captor.getValue().email());
        assertEquals("hashed-password", captor.getValue().passwordHash());
        assertEquals(Role.MODERATOR, captor.getValue().role());
        assertEquals("Модератор", captor.getValue().displayName());
    }

    @Test
    void skipsWhenModeratorAlreadyExists() {
        UserRepository users = Mockito.mock(UserRepository.class);
        PasswordHasher passwords = Mockito.mock(PasswordHasher.class);
        Mockito.when(users.findByEmail("moderator@shu.local"))
                .thenReturn(Optional.of(new User(
                        UUID.randomUUID(),
                        "moderator@shu.local",
                        "existing-hash",
                        Role.MODERATOR)));

        DefaultModeratorInitializer initializer = new DefaultModeratorInitializer(
                users,
                passwords,
                "moderator@shu.local",
                "moderator123");

        initializer.run(new DefaultApplicationArguments());

        Mockito.verify(users, Mockito.never()).save(Mockito.any());
    }

    @Test
    void skipsWhenPasswordIsBlank() {
        UserRepository users = Mockito.mock(UserRepository.class);
        PasswordHasher passwords = Mockito.mock(PasswordHasher.class);

        DefaultModeratorInitializer initializer = new DefaultModeratorInitializer(
                users,
                passwords,
                "moderator@shu.local",
                "   ");

        initializer.run(new DefaultApplicationArguments());

        Mockito.verifyNoInteractions(users);
    }
}
