package com.shu.auth.domain.repository;

import com.shu.auth.domain.model.User;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface UserRepository {
    Optional<User> findByEmail(String email);
    Optional<User> findById(UUID id);
    List<User> findAllByIds(Collection<UUID> ids);
    User save(User user);
}
